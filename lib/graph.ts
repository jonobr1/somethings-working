
/* The shape emitted by scripts/build-graph.mjs. */

export type LinkTarget =
  | { kind: 'internal'; id: string; pageId: string; anchor: string | null }
  | { kind: 'external'; href: string }
  | { kind: 'contact'; href: string }
  | { kind: 'glossary'; term: string };

export type Run = { text: string; link?: LinkTarget; noWrap?: boolean };
export type Field = { label: string; runs: Run[] };
export type Media = {
  src: string;
  poster?: string;
  preview?: string;
  embed?: { provider: 'youtube' | 'instagram'; id: string };
  width: number;
  height: number;
  alt: string;
  label?: string;
  caption: Run[];
};
export type WorkStep = { title: string; caption: string; paragraphs: string[] };
export type Source = {
  href: string;
  runs: { text: string; style: 'author' | 'title' | 'publication' | 'detail' }[];
  note: string;
};

export type BlockType =
  | 'eyebrow' | 'h1' | 'h2' | 'h3' | 'p' | 'lede' | 'cta' | 'link-cards' | 'project-cta' | 'pull'
  | 'caption' | 'note' | 'sources' | 'meta' | 'offering' | 'project' | 'clients' | 'cycle' | 'media';

export type Block = {
  type: BlockType;
  level?: number;
  anchor?: string | null;
  docId?: string | null;
  attach?: string | null;
  title?: string;
  runs?: Run[];
  fields?: Field[];
  media?: Media[];
  steps?: WorkStep[];
  items?: (Field | Source)[];
};

export type Citation = {
  author: string | null;
  client: string | null;
  offering: string | null;
  timescale: string | null;
  stage: string | null;
  updated: string | null;
  words: number;
  readingMinutes: number;
};

/** A page is what it says. Where it sits is a property of a layout. */
export type Page = {
  id: string;
  /** The identifying tab in the source document, and null for a page written
   *  in this repository rather than imported — which is what the header and
   *  the citation leave blank rather than invent. */
  tabId: string | null;
  title: string;
  shortTitle: string;
  kind: 'home' | 'about' | 'offerings' | 'projects' | 'contact' | 'case-study';
  order: number;
  citation: Citation;
  blocks: Block[];
};

export type Side = 'n' | 'e' | 's' | 'w';

export type Edge = {
  id: string;
  label: string;
  kind: 'cta' | 'inline' | 'note';
  from: { pageId: string; side: Side; x: number; y: number };
  to: { pageId: string; side: Side; anchor: string | null; x: number; y: number };
  path: { a: [number, number]; c1: [number, number]; c2: [number, number]; b: [number, number] };
};

/** One page's frame on the plane, at one measure. */
export type Placement = {
  x: number;
  y: number;
  width: number;
  height: number;
  /** Before the band snap; the frame is the snapped height. */
  contentHeight: number;
  anchors: Record<string, { y: number; docId: string | null; title: string }>;
};

/**
 * One measure's geometry. Page coordinates are shared across layouts — the
 * plane is permanent and a phone is given the same map, not a different one —
 * so only the column width, the heights that follow from it, and the wires
 * that are fanned across those heights differ.
 *
 * Ports are not here. A socket is the end of a wire, and the renderer reads
 * it off the wire; a separate record of the same point is a second truth.
 * Both are permanent: an edge's four points are decided here, at build time,
 * and nothing in the browser revises them.
 */
export type Layout = {
  measure: number;
  gutter: number;
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
  pages: Record<string, Placement>;
  edges: Edge[];
};

export type LayoutName = 'desktop' | 'phone';

export type Graph = {
  version: 2;
  generatedAt: string;
  source: { kind: 'google-doc'; documentId: string };
  units: {
    baseColumn: number;
    /** The leading every line box and margin in the column is a multiple of. */
    baseline: number;
    /** Four baselines: the finest cell the world grid draws. */
    cell: number;
    heightBandStep: number;
    /** Between the column and its margin apparatus. */
    gutterGap: number;
  };
  camera: { minZoom: number; maxZoom: number; overviewPadding: number };
  pages: Page[];
  layouts: Record<LayoutName, Layout>;
};

export const runsToText = (runs: Run[] | undefined): string =>
  (runs ?? []).map((r) => r.text).join('');

export function pageById(graph: Graph, id: string): Page | undefined {
  return graph.pages.find((p) => p.id === id);
}

/** Home has one public address. Fragments identify sections within a page. */
export function pageHref(pageId: string, anchor?: string | null) {
  const path = pageId === 'home' ? '/' : `/${pageId}`;
  return anchor ? `${path}#${anchor}` : path;
}

/** Gutter notes are pulled out of the column and attached to their anchor. */
export function splitMarginalia(page: Page) {
  const column: Block[] = [];
  const notes: Block[] = [];
  for (const block of page.blocks) {
    if (block.type === 'note') notes.push(block);
    else column.push(block);
  }
  return { column, notes };
}
