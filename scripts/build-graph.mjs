#!/usr/bin/env node
/**
 * content/pages/*.md + content/layout.json  ->  content/graph.json
 *
 * The eventual Google-Doc importer replaces the front half of this file only:
 * parse a tab into `Page`, and everything downstream (edges, ports, bands,
 * citations) keeps working. Page identity is the doc tab id; anchor identity is
 * the doc heading id, so the link graph survives the swap.
 */
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PAGES_DIR = join(ROOT, 'content/pages');
const layout = JSON.parse(readFileSync(join(ROOT, 'content/layout.json'), 'utf8'));

const { baseColumn: BASE, baseline: LINE, heightBandStep: BAND, gutterGap: GAP } = layout.units;
const MEASURES = layout.measures;

/* ------------------------------------------------------------------ parsing */

function parseFrontmatter(src) {
  const m = src.match(/^---\n([\s\S]*?)\n---\n?/);
  if (!m) return [{}, src];
  const meta = {};
  for (const line of m[1].split('\n')) {
    const i = line.indexOf(':');
    if (i < 0) continue;
    const key = line.slice(0, i).trim();
    let value = line.slice(i + 1).trim();
    if (value === 'null' || value === '') value = null;
    meta[key] = value;
  }
  return [meta, src.slice(m[0].length)];
}

function runsToText(runs) {
  return (runs ?? []).map((r) => r.text).join('');
}

const INLINE = /\[([^\]]+)\]\(([^)]+)\)/g;

/** Split a string into runs; link runs carry a resolved target. */
function parseInline(text, ctx) {
  const runs = [];
  let last = 0;
  let m;
  INLINE.lastIndex = 0;
  while ((m = INLINE.exec(text))) {
    if (m.index > last) runs.push({ text: text.slice(last, m.index) });
    const [, label, raw] = m;
    runs.push({ text: label, link: resolveTarget(raw, label, ctx) });
    last = m.index + m[0].length;
  }
  if (last < text.length) runs.push({ text: text.slice(last) });
  return runs.length ? runs : [{ text }];
}

function resolveTarget(raw, label, ctx) {
  if (raw.startsWith('page:')) {
    const [pageId, anchor = null] = raw.slice(5).split('#');
    const id = `${ctx.slug}:${ctx.blockIndex}:${ctx.runSeq++}`;
    ctx.links.push({ id, label, from: ctx.slug, to: pageId, anchor, kind: ctx.kind });
    return { kind: 'internal', id, pageId, anchor };
  }
  if (raw.startsWith('glossary:')) return { kind: 'glossary', term: raw.slice(9) };
  if (raw.startsWith('mailto:')) return { kind: 'contact', href: raw };
  return { kind: 'external', href: raw };
}

function parseFields(lines, ctx) {
  const fields = [];
  for (const line of lines) {
    const i = line.indexOf(':');
    if (i < 0) continue;
    fields.push({
      label: line.slice(0, i).trim(),
      runs: parseInline(line.slice(i + 1).trim(), ctx),
    });
  }
  return fields;
}

const HEADING = /^(#{1,3})\s+(.*?)(?:\s*\{#([\w-]+)\})?\s*$/;
const DIRECTIVE = /^::(\w+)(.*)$/;

function parseAttrs(rest) {
  const attrs = {};
  for (const tok of rest.trim().split(/\s+/).filter(Boolean)) {
    if (tok.startsWith('#')) attrs.anchor = tok.slice(1);
    else {
      const i = tok.indexOf('=');
      if (i > 0) attrs[tok.slice(0, i)] = tok.slice(i + 1);
    }
  }
  return attrs;
}

function parsePage(file) {
  const src = readFileSync(join(PAGES_DIR, file), 'utf8');
  const [fm, body] = parseFrontmatter(src);
  const ctx = { slug: fm.slug, links: [], blockIndex: 0, runSeq: 0, kind: 'inline' };
  const blocks = [];

  for (const chunk of body.split(/\n{2,}/).map((c) => c.trim()).filter(Boolean)) {
    const lines = chunk.split('\n');
    ctx.blockIndex = blocks.length;
    ctx.runSeq = 0;

    const dir = lines[0].match(DIRECTIVE);
    if (dir) {
      const [, type, rest] = dir;
      const attrs = parseAttrs(rest);
      const inner = lines.slice(1);
      ctx.kind = type === 'cta' ? 'cta' : type === 'note' || type === 'sources' ? 'note' : 'inline';

      if (type === 'offering' || type === 'project') {
        const h = inner[0]?.match(HEADING);
        blocks.push({
          type,
          anchor: attrs.anchor ?? h?.[3] ?? null,
          docId: attrs.doc ?? null,
          title: h ? h[2].replace(/\*\*/g, '') : '',
          fields: parseFields(inner.slice(h ? 1 : 0), ctx),
        });
      } else if (type === 'meta' || type === 'sources') {
        blocks.push({
          type,
          items:
            type === 'sources'
              ? inner.map((l) => ({ runs: parseInline(l, ctx) }))
              : parseFields(inner, ctx),
        });
      } else {
        blocks.push({
          type,
          attach: attrs.attach ?? null,
          runs: parseInline(inner.join(' '), ctx),
        });
      }
      ctx.kind = 'inline';
      continue;
    }

    const h = chunk.match(HEADING);
    if (h) {
      const level = h[1].length;
      blocks.push({
        type: `h${level}`,
        level,
        anchor: h[3] ?? slugify(h[2]),
        docId: null,
        runs: parseInline(h[2].replace(/\*\*/g, ''), ctx),
      });
      continue;
    }

    blocks.push({ type: 'p', runs: parseInline(lines.join(' '), ctx) });
  }

  return { fm, blocks, links: ctx.links };
}

const slugify = (s) =>
  s
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

/* ------------------------------------------------- estimated vertical layout */

/* Block heights at a given measure. The constants were tuned at the desktop
 * column, and `d` is this layout's measure as a fraction of it: a narrower
 * column fits proportionally fewer words on a line, so the same page is
 * taller. It is an estimate, and the plane is built on it rather than on the
 * browser's own layout, because an estimate computed here is the same number
 * on every load and in every viewport, and a measurement is not. The frame
 * takes it as a floor — the mounted node carries `min-height`, so real text
 * running long lengthens the column without moving anything else — and the
 * anchor rows it yields are where both the wires end and the camera lands.
 * Over-estimating costs a little air inside a frame; under-estimating puts
 * prose outside one, so every constant below is rounded the safe way. */
const WORDS_PER_LINE = 11;
/* Words a line holds at the base measure, per kind of type. Not guessed:
 * measured off the rendered pages with every block landing on a whole number
 * of baselines, then rounded down to the largest value that never
 * under-counts a real line — an over-estimate leaves air inside the frame,
 * an under-estimate puts prose outside it. */
const CAP = { h1: 8.5, h2: 9, lede: 13, pull: 10, caption: 14 };
/** The label column of a field, plus its gap, in base-measure units. */
const LABEL_COLUMN = 128;
/** Words per line in a field value at the base measure: fewer than in prose,
 *  because field values are proper nouns and dates rather than sentences. */
const FIELD_WORDS = 8.5;

function wordsIn(text) {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

function fieldWords(f) {
  const runs = (f.runs ?? []).map((r) => r.text).join(' ');
  return wordsIn((f.label ? f.label + ' ' : '') + runs);
}

/* A block's box, in baselines.
 *
 * `rows` is how many baselines the block's own content occupies; `before` and
 * `after` are the margins above and below it, also in baselines. They are
 * kept separate because CSS collapses adjacent vertical margins — the gap
 * between two blocks is the larger of the two, not their sum — and summing
 * them here is how the estimate used to run tall. Every number below is read
 * straight off `app/canvas.css`: one baseline is `--line`, a heading sets two
 * per text line, everything else sets one. */
function blockBox(block, d) {
  const words = countWords(block);
  const lines = (perLine) => Math.max(1, Math.ceil(words / (perLine * d)));
  // A field is a label column beside a value that wraps. At the phone measure
  // the label sits on its own baseline above the value instead
  // (`.surface[data-measure='phone'] .field`), which costs a line and hands
  // the value the whole column back — so the wrap point is the value column's
  // real width either way, not a constant.
  const stacked = d < 1;
  const valueWidth = stacked ? BASE * d : BASE * d - LABEL_COLUMN;
  const perLine = (FIELD_WORDS / (BASE - LABEL_COLUMN)) * valueWidth;
  const fieldRows = (list) =>
    (list ?? []).reduce(
      (n, f) => n + Math.max(1, Math.ceil(fieldWords(f) / perLine)) + (stacked ? 1 : 0),
      0,
    );
  switch (block.type) {
    case 'eyebrow': return { rows: 1, before: 0, after: 1 };
    case 'h1': return { rows: lines(CAP.h1) * 2, before: 2, after: 1 };
    case 'h2': return { rows: lines(CAP.h2), before: 2, after: 1 };
    case 'h3': return { rows: 1, before: 1, after: 0 };
    case 'lede': return { rows: lines(CAP.lede), before: 0, after: 1 };
    case 'pull': return { rows: lines(CAP.pull), before: 1, after: 1 };
    case 'cta': return { rows: 1, before: 1, after: 1 };
    case 'caption': return { rows: lines(CAP.caption), before: 0, after: 1 };
    case 'note': return { rows: 0, before: 0, after: 0 };     // lives in the gutter
    case 'sources': return { rows: 0, before: 0, after: 0 };  // ditto
    case 'meta': return { rows: fieldRows(block.items), before: 0, after: 1 };
    // An entry rules off above itself: a baseline of padding, then its
    // heading, then its fields.
    case 'offering':
    case 'project': return { rows: 1 + 1 + fieldRows(block.fields), before: 1, after: 1 };
    default: return { rows: lines(WORDS_PER_LINE), before: 0, after: 1 };
  }
}

function countWords(block) {
  const fromRuns = (runs) => (runs ?? []).map((r) => r.text).join(' ');
  let text = fromRuns(block.runs);
  if (block.fields) text += ' ' + block.fields.map((f) => f.label + ' ' + fromRuns(f.runs)).join(' ');
  if (block.items) text += ' ' + block.items.map((i) => (i.runs ? fromRuns(i.runs) : i.label + ' ' + fromRuns(i.runs))).join(' ');
  if (block.title) text += ' ' + block.title;
  return wordsIn(text);
}

/* ------------------------------------------------------------------- sides */

function sideFor(dx, dy) {
  return Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'e' : 'w') : dy > 0 ? 's' : 'n';
}

function portPoint(rect, side, t) {
  const { x, y, width: w, height: h } = rect;
  switch (side) {
    case 'n': return { x: x + w * t, y, nx: 0, ny: -1 };
    case 's': return { x: x + w * t, y: y + h, nx: 0, ny: 1 };
    case 'w': return { x, y: y + h * t, nx: -1, ny: 0 };
    default:  return { x: x + w, y: y + h * t, nx: 1, ny: 0 };
  }
}

/* ------------------------------------------------------------------ content */

const files = readdirSync(PAGES_DIR).filter((f) => f.endsWith('.md'));
const parsed = files.map(parsePage);

/* A page is what it says; where it sits is a property of a layout, not of the
 * page. Splitting them is what lets one body of prose have a desktop measure
 * and a phone measure on the same permanent plane. */
const pages = parsed
  .map(({ fm, blocks }) => {
    const place = layout.pages[fm.slug];
    if (!place) throw new Error(`content/layout.json has no coordinates for "${fm.slug}"`);
    const words = blocks.reduce((n, b) => n + countWords(b), 0);
    return {
      id: fm.slug,
      tabId: fm.tabId,
      title: fm.title,
      shortTitle: fm.shortTitle ?? fm.title,
      kind: fm.kind,
      order: place.order,
      citation: {
        author: fm.author ?? null,
        client: fm.client ?? null,
        offering: fm.offering ?? null,
        timescale: fm.timescale ?? null,
        stage: fm.stage ?? null,
        updated: fm.updated ?? null,
        words,
        readingMinutes: Math.max(1, Math.round(words / 220)),
      },
      blocks,
    };
  })
  .sort((a, b) => a.order - b.order);

const known = new Set(pages.map((p) => p.id));
const rawLinks = parsed.flatMap((p) => p.links).filter((l) => known.has(l.to));

/* ------------------------------------------------------------------ geometry */

/* Wires for one set of placed frames. Which side a wire leaves from is the
 * dominant axis between the two page centres; where along that side is an
 * even fan, ordered by angle so the fan does not cross itself. Both follow
 * from the frames and from nothing else, so both are recomputed per layout —
 * and neither is ever recomputed again. A socket is a permanent feature of
 * the plane, like the frame it sits on: these numbers are what the renderer
 * draws, and it measures nothing.
 *
 * A socket deliberately does not aim at the row of the heading a link points
 * into, which is the obvious thing to want and the thing the browser used to
 * be asked for at runtime. The build has an estimate of that row — it is
 * what the camera flies to — but the estimate runs long and the error
 * compounds down a page: measured against the real text, the last anchor in
 * `offerings` is seventeen baselines below where the estimate puts it. A
 * socket placed there would point at empty frame, which is a worse answer
 * than an honest fan, and the only way to do better is to ask the browser —
 * which is how the sockets came to move in the first place. The fan says
 * which wire this is, not where in the page it lands; the colour and the
 * direction of the pulse say the rest. */
function edgesFor(placed) {
  const slots = new Map();
  const meta = new Map();
  const key = (id, side) => `${id}|${side}`;

  for (const link of rawLinks) {
    const a = placed[link.from];
    const b = placed[link.to];
    const ac = { x: a.x + a.width / 2, y: a.y + a.height / 2 };
    const bc = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
    const m = {
      fromSide: sideFor(bc.x - ac.x, bc.y - ac.y),
      toSide: sideFor(ac.x - bc.x, ac.y - bc.y),
      angle: Math.atan2(bc.y - ac.y, bc.x - ac.x),
    };
    meta.set(link, m);
    for (const [id, side] of [[link.from, m.fromSide], [link.to, m.toSide]]) {
      if (!slots.has(key(id, side))) slots.set(key(id, side), []);
      slots.get(key(id, side)).push(link);
    }
  }

  for (const list of slots.values()) list.sort((p, q) => meta.get(p).angle - meta.get(q).angle);

  const slotT = (id, side, link) => {
    const list = slots.get(key(id, side));
    return (list.indexOf(link) + 1) / (list.length + 1);
  };

  return rawLinks.map((link) => {
    const m = meta.get(link);
    const from = portPoint(placed[link.from], m.fromSide, slotT(link.from, m.fromSide, link));
    const to = portPoint(placed[link.to], m.toSide, slotT(link.to, m.toSide, link));
    const dx = to.x - from.x, dy = to.y - from.y;
    const span = Math.hypot(dx, dy) || 1;
    // Matches `controls` in app/canvas/overlay.ts; see the note there.
    const push = ((from.nx - to.nx) * dx + (from.ny - to.ny) * dy) / span;
    const reach = Math.min(1900, push > 0 ? span / push : Infinity, Math.max(240, span * 0.46));
    return {
      id: link.id,
      label: link.label,
      kind: link.kind,
      from: { pageId: link.from, side: m.fromSide, x: from.x, y: from.y },
      to: { pageId: link.to, side: m.toSide, anchor: link.anchor, x: to.x, y: to.y },
      path: {
        a: [from.x, from.y],
        c1: [from.x + from.nx * reach, from.y + from.ny * reach],
        c2: [to.x + to.nx * reach, to.y + to.ny * reach],
        b: [to.x, to.y],
      },
    };
  });
}

/* Ports are not emitted. A socket is the end of a wire, so the renderer reads
 * it off the wire; a second record of the same point is a second truth. */

function geometryFor(measure, gutter) {
  const d = measure / BASE;
  const placed = {};

  for (const { fm, blocks } of parsed) {
    const place = layout.pages[fm.slug];
    let rows = 1;                               // the rule above the column
    let prevAfter = 0;
    const anchors = {};
    /* The column the browser will actually set, not the blocks as authored.
     * A leading eyebrow that only repeats the page's own name is dropped
     * there (see `PageNode` in app/canvas/canvas-root.tsx) and has to be
     * dropped here too: counted, it put every row on these pages a baseline
     * low, and every wire and camera that aims at one with it. */
    const said = new Set(
      [fm.title, fm.shortTitle ?? fm.title, fm.kind.replace('-', ' ')]
        .map((t) => String(t).trim().toLowerCase()),
    );
    const column = blocks.filter((b) => blockBox(b, d).rows > 0);
    const first = column[0];
    const set =
      first && first.type === 'eyebrow' && said.has(runsToText(first.runs).trim().toLowerCase())
        ? column.slice(1)
        : column;
    for (const b of set) {
      const box = blockBox(b, d);
      if (box.rows === 0) continue;             // gutter material costs the column nothing
      // Collapsed margins: the gap between two blocks is the larger of the
      // two, not their sum. The first block keeps its own, because the rule
      // and the padding above it stop that one collapsing out.
      rows += Math.max(prevAfter, box.before);
      const top = rows * LINE;
      rows += box.rows;
      prevAfter = box.after;
      if (b.anchor) {
        anchors[b.anchor] = { y: top, docId: b.docId ?? null, title: b.title || runsToText(b.runs) };
      }
    }
    // Plus air below the last line. The last block's own bottom margin
    // collapses out of the column, so it is not counted.
    const contentHeight = (rows + 4) * LINE;
    placed[fm.slug] = {
      x: place.x,
      y: place.y,
      width: measure,
      height: Math.max(BAND, Math.ceil(contentHeight / BAND) * BAND),
      contentHeight: Math.round(contentHeight),
      anchors,
    };
  }

  // The gutter is part of the page, so it counts toward the plane.
  const span = GAP + gutter;
  const all = Object.values(placed);
  const xs = all.flatMap((p) => [p.x, p.x + p.width + span]);
  const ys = all.flatMap((p) => [p.y, p.y + p.height]);

  return {
    measure,
    gutter,
    bounds: { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) },
    pages: placed,
    edges: edgesFor(placed),
  };
}

const layouts = {};
for (const [name, m] of Object.entries(MEASURES)) {
  layouts[name] = geometryFor(m.column, m.gutter);
}

const graph = {
  version: 2,
  generatedAt: new Date().toISOString(),
  source: { kind: 'google-doc', documentId: '1uANOTinoeWcaUaQ9Im08fZ5qUlIZumx6-9Y3pZ5k3PI' },
  units: { baseColumn: BASE, baseline: LINE, cell: layout.units.cell, heightBandStep: BAND, gutterGap: GAP },
  camera: layout.camera,
  pages,
  layouts,
};

writeFileSync(join(ROOT, 'content/graph.json'), JSON.stringify(graph, null, 2) + '\n');

const external = parsed.flatMap((p) => p.links).filter((l) => !known.has(l.to));
console.log(`graph.json  ${pages.length} pages · ${rawLinks.length} internal edges`);
for (const [name, L] of Object.entries(layouts)) {
  const tallest = Object.entries(L.pages).sort((a, b) => b[1].height - a[1].height)[0];
  console.log(
    `  ${name.padEnd(8)} measure ${String(L.measure).padStart(4)} · ` +
    `bounds ${L.bounds.minX},${L.bounds.minY} → ${L.bounds.maxX},${L.bounds.maxY} · ` +
    `tallest ${tallest[0]} ${tallest[1].height}`,
  );
}
console.log(`            ${pages.reduce((n, p) => n + p.citation.words, 0)} words`);
if (external.length) console.warn(`  unresolved internal targets: ${external.map((l) => l.to).join(', ')}`);
