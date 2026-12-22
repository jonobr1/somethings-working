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
import { useRouter, useSelectedLayoutSegment } from 'next/navigation';
import { Canvas } from 'react-two.js';
import type { Graph, Layout, LayoutName, Page, Placement } from '@/lib/graph';
import { pageById, pageHref, runsToText, splitMarginalia } from '@/lib/graph';
import { assignColors } from '@/lib/palette';
import { BlockView, CitationBlock, Copy, MarginNote, Offering } from './blocks';
import { BODY, LEGIBLE } from './overlay';
import { Wordmark, wordmarkBox } from './wordmark';
import { Scene, type FlightCommand, type Place, type SceneBridge } from './scene';
import { ActivePlayer, type Player } from './use-media-visibility';

type Destination = Place & Pick<FlightCommand, 'viaEdge' | 'mode'>;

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
  // Vercel can render / with the internal pathname /index. The matched
  // route still has no child segment, on both the server and the client.
  const slug = useSelectedLayoutSegment();
  const page = slug === null
    ? graph.pages.find((p) => p.kind === 'home')
    : pageById(graph, slug);
  if (!page) return null; // Leave unknown paths to Next's not-found page.
  return (
    <main className="canvas-page">
      <CanvasWorld graph={graph} routeId={page.id} />
    </main>
  );
}

function CanvasWorld({ graph, routeId }: { graph: Graph; routeId: string }) {
  const router = useRouter();
  const viewport = useRef<HTMLDivElement | null>(null);
  const surface = useRef<HTMLDivElement | null>(null);
  const overlayEl = useRef<HTMLCanvasElement | null>(null);
  const labels = useRef<HTMLDivElement | null>(null);
  const activePlayer = useRef<Player | null>(null);

  const measure = useMeasure();
  const layout: Layout = graph.layouts[measure];

  const bridge = useRef<SceneBridge>({
    command: null,
    texture: new Map(),
    highlight: null,
    scale: 1,
  });

  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  // Page navigation and touch zoom share the same reading size. Include
  // the notes only when the resulting type is still large enough to read.
  const width = size?.width ?? 0;
  const spread = layout.measure + graph.units.gutterGap + layout.gutter;
  const wide = (width * 0.88 * BODY) / spread >= LEGIBLE;
  const framed = wide ? spread : layout.measure;
  const readingScale = Math.min(graph.camera.maxZoom, Math.max(0.3, width * (wide ? 0.88 : 0.92) / framed));
  // Render the requested page in full on the server, then keep every page
  // visited by the camera mounted for the lifetime of the shared layout.
  const [open, setOpen] = useState(() => new Set([routeId]));
  const [pending, setPending] = useState<Destination | null>(null);
  const [focus, setFocus] = useState<Place | null>({ pageId: routeId, anchor: null });
  const byId = useMemo(() => new Map(graph.pages.map((p) => [p.id, p])), [graph.pages]);
  const colors = useMemo(() => assignColors(graph.pages.map((p) => p.id)), [graph.pages]);
  const offerings = useMemo(() => graph.pages.find((p) => p.kind === 'offerings')
    ?.blocks.filter((b) => b.type === 'offering').map((b) => b.anchor!) ?? [], [graph]);
  const [offering, setOffering] = useState(offerings[0]);

  const address = useCallback(({ pageId, anchor }: Place, replace = false) => {
    const href = pageHref(pageId, anchor);
    if (href === location.pathname + location.search + location.hash) return;
    if (replace) router.replace(href, { scroll: false });
    else router.push(href, { scroll: false });
  }, [router]);

  const aim = useCallback((destination: Destination) => {
    const { pageId, anchor } = destination;
    if (!byId.has(pageId)) return;
    if (byId.get(pageId)?.kind === 'offerings') {
      setOffering(anchor && offerings.includes(anchor) ? anchor : offerings[0]);
    }
    setOpen((prev) => prev.has(pageId) ? prev : new Set(prev).add(pageId));
    setPending(destination);
  }, [byId, offerings]);

  const goTo = useCallback((pageId: string, anchor: string | null, viaEdge?: string | null) => {
    if (!byId.has(pageId)) return;
    aim({ pageId, anchor, viaEdge, mode: 'fly' });
    address({ pageId, anchor });
  }, [aim, address, byId]);

  const selectOffering = useCallback((anchor: string) => {
    const next = { pageId: 'offerings', anchor };
    setOffering(anchor);
    setFocus(next);
    address(next);
  }, [address]);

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

  // Panning to a page replaces the current entry. A free pan or zoom
  // leaves the last readable URL alone, and never emits camera coordinates.
  useEffect(() => {
    bridge.current.onPlace = (place) => {
      if (!place) {
        // Resizing an overview should preserve the user's camera.
        setFocus(null);
        return;
      }
      let { pageId, anchor } = place;
      if (pageId === 'offerings' && anchor && offerings.includes(anchor)) anchor = offering;
      const next = { pageId, anchor };
      setFocus(next);
      address(next, true);
    };
    return () => { bridge.current.onPlace = undefined; };
  }, [address, offering, offerings]);

  // Wait for the destination and the correct measure to be committed before
  // issuing a camera command. A resize during the intro updates its endpoint.
  const previousSize = useRef(size);
  const previousMeasure = useRef(measure);
  useLayoutEffect(() => {
    if (!size || (measure === 'phone') !== window.matchMedia(PHONE).matches) return;
    const resized = previousSize.current !== size || previousMeasure.current !== measure;
    previousSize.current = size;
    previousMeasure.current = measure;
    const destination = pending ?? (resized && focus ? { ...focus, mode: 'resize' as const } : null);
    if (!destination || !open.has(destination.pageId)) return;
    const place = layout.pages[destination.pageId];
    if (!place) return;

    const anchorY = destination.anchor ? place.anchors[destination.anchor]?.y : undefined;
    const y = anchorY !== undefined
      ? place.y + anchorY + size.height / (readingScale * 3)
      : place.y + Math.min(place.height, size.height / readingScale) / 2;

    let target = { x: place.x + framed / 2, y, scale: readingScale };
    // Rotating a phone during playback should frame the movie and timeline.
    // The heading can be several screens away from the playing figure.
    const clip = activePlayer.current?.element;
    if (destination.mode === 'resize' && clip) {
      const column = clip.closest('.is-focused')?.getBoundingClientRect();
      const controls = clip.closest('figure')?.querySelector('.media-controls')?.getBoundingClientRect();
      if (column && controls) {
        const top = clip.getBoundingClientRect().top;
        const scale = column.width / place.width;
        target = {
          x: place.x + place.width / 2,
          y: place.y + ((top + controls.bottom) / 2 - column.top) / scale,
          scale: Math.min(readingScale, size.height * 0.96 * scale / (controls.bottom - top)),
        };
      }
    }

    bridge.current.command = {
      target,
      mode: destination.mode,
      viaEdge: pending?.viaEdge,
    };
    if (pending) {
      setFocus({ pageId: pending.pageId, anchor: pending.anchor });
      setPending(null);
    }
  }, [pending, open, focus, size, measure, layout, framed, readingScale]);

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

  // The shared canvas handles clicks immediately. Browser history and
  // directly edited fragments enter here instead, without adding an entry.
  const initialized = useRef(false);
  useLayoutEffect(() => {
    const restore = (initial: boolean) => {
      const { pathname, search, hash } = window.location;
      const params = new URLSearchParams(search);
      const coordinates = pathname === '/' ? params.get('c')?.split(',').map(Number) : null;
      if (coordinates?.length === 3 && coordinates.every(Number.isFinite)) {
        const [x, y, z] = coordinates;
        const scale = Math.min(graph.camera.maxZoom, Math.max(graph.camera.minZoom, z));
        bridge.current.command = { target: { x, y, scale }, mode: 'snap' };
        setFocus(null);
        address({ pageId: 'home', anchor: null }, true);
        return;
      }
      const pageId = pathname === '/' ? 'home' : pathname.slice(1);
      const anchor = hash.slice(1) || null;
      const intro = initial && pathname === '/' && !anchor;
      aim({ pageId, anchor, mode: intro ? 'intro' : initial ? 'snap' : 'fly' });
    };
    // An App Router transition can refresh the graph or router object
    // without remounting the scene. Keep any flight already in progress.
    if (!initialized.current) {
      initialized.current = true;
      restore(true);
    }
    const onHistory = () => restore(false);
    window.addEventListener('popstate', onHistory);
    window.addEventListener('hashchange', onHistory);
    return () => {
      window.removeEventListener('popstate', onHistory);
      window.removeEventListener('hashchange', onHistory);
    };
  }, [aim, address, graph.camera]);

  /* Intercept internal links. They remain real hrefs for crawlers and for
   * middle-click; on a plain click the camera moves instead — and when the
   * link has a wire on the plane, it moves *along* it. */
  const onClick = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      const el = (event.target as HTMLElement).closest<HTMLAnchorElement>('a[data-page]');
      if (!el) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
      event.preventDefault();
      goTo(el.dataset.page!, el.dataset.anchor || null, el.dataset.edgeId || null);
    },
    [goTo],
  );

  const onOver = useCallback((event: React.MouseEvent<HTMLDivElement>) => {
    const el = (event.target as HTMLElement).closest<HTMLAnchorElement>('a[data-edge-id]');
    bridge.current.highlight = el?.dataset.edgeId ?? null;
  }, []);

  // A page's heading and notes sit outside its frame. Keep its controls
  // available while any of the three parts can be seen, even during a pan.
  useLayoutEffect(() => {
    const host = surface.current;
    if (!host) return;
    const visible = new Set<Element>();
    const observer = new IntersectionObserver((entries) => {
      for (const { target, isIntersecting } of entries) {
        if (isIntersecting) visible.add(target);
        else visible.delete(target);
        const page = target.parentElement!;
        page.inert = !Array.from(page.children).some(el => visible.has(el));
      }
    });
    // Tab can arrive before the first intersection report. Until then,
    // only the requested page should be able to move the camera on focus.
    for (const page of host.querySelectorAll<HTMLElement>('.page-node')) {
      page.inert = !page.classList.contains('is-focused');
      for (const el of page.children) observer.observe(el);
    }
    return () => observer.disconnect();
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
        const record = (r: DOMRect, picture = false) => {
          if (r.width < 1 || r.height < 1) return;
          // Text resolves to its x-height on the map. Pictures keep their
          // whole footprint, including when the player is paused.
          quads.push(
            (r.left - origin.left) / scale,
            (r.top - origin.top + (picture ? 0 : r.height * 0.24)) / scale,
            r.width / scale,
            (picture ? r.height : r.height * 0.5) / scale,
          );
        };
        const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
        for (let text = walker.nextNode(); text; text = walker.nextNode()) {
          if (!text.nodeValue || !text.nodeValue.trim()) continue;
          if (text.parentElement?.closest('.media-sequence figure:not(:first-of-type), .media-controls')) continue;
          if (text.parentElement?.closest('.offering[data-expanded="false"] .offering-detail, .work-cycle li:not(:has(:checked)) .work-copy, .button-hover, .card-hover, .card-slot[inert], .marquee-repeat, .client-track')) continue;
          // A moving title leaves one stationary line inside its card on the map.
          const marquee = text.parentElement?.closest('.marquee[data-overflow]');
          if (marquee) {
            record(marquee.getBoundingClientRect());
            continue;
          }
          range.selectNodeContents(text);
          // One rect per line fragment, so a paragraph broken around an inline
          // link gives its real pieces and the last line keeps its real rag.
          for (const r of range.getClientRects()) record(r);
        }
        for (const mark of node.querySelectorAll('.client-skeleton span')) record(mark.getBoundingClientRect());
        for (const art of node.querySelectorAll('.media-art')) {
          if (!art.closest('figure:not(:first-of-type)')) record(art.getBoundingClientRect(), true);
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
  }, [open, layout, offering]);

  return (
    <div
      className="viewport"
      ref={viewport}
      onClick={onClick}
      onMouseOver={onOver}
    >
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
              readingScale={readingScale}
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
        <Wordmark box={wordmarkBox(layout, graph.units.cell)} />
        <ActivePlayer.Provider value={activePlayer}>
          <div className="pages">
            {graph.pages.map((page) => (
              <PageNode
                key={page.id}
                page={page}
                place={layout.pages[page.id]}
                gutter={layout.gutter}
                open={open.has(page.id)}
                focused={focus?.pageId === page.id}
                colors={colors}
                offering={offering}
                onSelectOffering={selectOffering}
              />
            ))}
          </div>
        </ActivePlayer.Provider>
      </div>

      {/* The map's own labels, placed every frame by the scene. Anchors, so
        * they are crawlable and middle-clickable; the click handler above
        * turns a plain click into a camera move. */}
      <div className="labels" ref={labels}>
        {graph.pages.map((page) => (
          <a
            key={page.id}
            className="page-label"
            href={pageHref(page.id)}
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
  colors,
  offering,
  onSelectOffering,
}: {
  page: Page;
  place: Placement;
  gutter: number;
  open: boolean;
  focused: boolean;
  colors: ReadonlyMap<string, string>;
  offering: string;
  onSelectOffering: (anchor: string) => void;
}) {
  const [startedAsPreview] = useState(!open);
  const { column, notes } = useMemo(() => {
    const split = splitMarginalia(page);
    // Omit a leading eyebrow that repeats the page name or map label.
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
  const firstOffering = column.findIndex((b) => b.type === 'offering');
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
        ['--page' as string]: colors.get(page.id) ?? 'var(--ink)',
        ['--gutter' as string]: `${gutter}px`,
      }}
    >
      <header className="page-head">
        <div className="page-head-row">
          <span className="page-kind">{kicker}</span>
          <span className="page-tab">{page.tabId}</span>
        </div>
        <h2 className="page-name">
          <a href={pageHref(page.id)} data-page={page.id} data-anchor="">
            <Copy text={page.title} />
          </a>
        </h2>
      </header>

      <aside className="gutter">
        <CitationBlock page={page} />
        {notes.map((note, i) => (
          <MarginNote key={i} block={note} index={i} />
        ))}
      </aside>

      <article className={`prose${open ? '' : ' is-preview'}`}>
        {(open ? column : preview).map((block, i) => {
          const mark = open && block.anchor ? anchorIndex.get(block.anchor) : undefined;
          /* Everything the preview already showed is exactly where it was, and
           * is left alone. Only what the opening actually added arrives, in
           * reading order, a beat apart. Opacity and transform only — a block
           * that animated its height would move the blocks below it. */
          const fresh = startedAsPreview && open && i >= preview.length;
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
                <sup className="in-text-mark" aria-hidden="true">
                  {mark + 1}
                </sup>
              )}
              {block.type === 'offering' ? (
                <Offering
                  block={block}
                  colors={colors}
                  index={i - firstOffering}
                  expanded={block.anchor === offering}
                  focused={focused}
                  onSelect={onSelectOffering}
                />
              ) : <BlockView block={block} focused={focused} width={place.width} colors={colors} />}
            </div>
          );
        })}
      </article>
    </div>
  );
}
