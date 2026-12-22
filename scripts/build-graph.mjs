#!/usr/bin/env node
/**
 * content/pages/*.md + content/layout.json  ->  content/graph.json
 *
 * The eventual Google-Doc importer replaces the front half of this file only:
 * parse a tab into `Page`, and everything downstream (edges, ports, bands,
 * citations) keeps working. Page identity is the doc tab id; anchor identity is
 * the doc heading id, so the link graph survives the swap.
 */
import { accessSync, readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { mediaSize } from '../lib/media.mjs';
import { smartQuotes, typesetPageCopy } from '../lib/typography.mjs';
import { EXTERNAL_ICON, EXTERNAL_ICON_EM, face, wrapLines, packLines, widthOf } from './font-metrics.mjs';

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

function measuredText(runs) {
  return (runs ?? []).map(r => {
    const text = r.noWrap ? r.text.replaceAll(' ', '\u00a0').replaceAll('-', '\u2011') : r.text;
    return text + (r.link?.kind === 'external' ? EXTERNAL_ICON : '');
  }).join('');
}

const INLINE = /\[([^\]]+)\]\(([^)]+)\)|\{\{[^{}]+\}\}/g;

/** Double braces keep a phrase or a whole link label on one line. */
function parseInline(text, ctx) {
  const runs = [];
  let last = 0;
  let m;
  INLINE.lastIndex = 0;
  while ((m = INLINE.exec(text))) {
    if (m.index > last) runs.push({ text: text.slice(last, m.index) });
    const [, value = m[0], raw] = m;
    const noWrap = value.startsWith('{{') && value.endsWith('}}');
    const label = noWrap ? value.slice(2, -2) : value;
    const run = { text: label };
    if (noWrap) run.noWrap = true;
    if (raw) run.link = resolveTarget(raw, label, ctx);
    runs.push(run);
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

// A citation is a linked title, author, publication, date and note. Empty
// fields are intentional when a source has no known byline or date.
function parseSource(line) {
  const [link, author, publication, date, note] = line.split('|').map(s => s.trim());
  const match = link.match(/^\[([^\]]+)\]\((https?:\/\/[^)]+)\)$/);
  if (!match || !publication || !note) throw new Error('Invalid citation: ' + line);
  const [, title, href] = match;
  const url = new URL(href);
  const runs = [];
  if (author) runs.push({ style: 'author', text: author + '. ' });
  runs.push({ style: 'title', text: '“' + title + '.” ' });
  const [name, platform = ''] = publication.split(/(?= \()/);
  runs.push({ style: 'publication', text: name });
  const updated = date.startsWith('updated ');
  runs.push({ style: 'author', text: platform + (date ? updated ? ', updated ' : ', ' : '.') });
  if (date) runs.push({ style: 'detail', text: date.replace(/^updated /, '') + '.' });
  // Keep long Slides IDs in the link, outside the printed reference.
  if (url.hostname !== 'docs.google.com') {
    runs.push({ style: 'detail', text: ' ' + url.hostname.replace(/^www\./, '') + url.pathname.replace(/\/$/, '') });
  }
  return { href, runs, note: smartQuotes(note) };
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

// A video takes its dimensions from its matching poster. Missing files
// should fail the build rather than leave a hole in the reading column.
async function parseMedia(line, ctx, cover, sequence, attrs) {
  const [file, alt, text, label] = line.split('|').map(s => s.trim());
  const video = file.endsWith('.mp4');
  const embed = attrs.youtube ? { provider: 'youtube', id: attrs.youtube }
    : attrs.instagram ? { provider: 'instagram', id: attrs.instagram } : undefined;
  if (embed && (cover || video || sequence || !label || (attrs.youtube && attrs.instagram) ||
      !/^[\w-]{11}$/.test(embed.id))) throw new Error('Invalid hosted media: ' + line);
  if (!/^[a-z0-9-]+\.(webp|mp4)$/.test(file) || !alt || !text ||
      ((sequence || video) && !label) || (video && (sequence || cover))) {
    throw new Error('Invalid project media: ' + line);
  }
  const src = `/media/${ctx.slug}/${file}`;
  const poster = video ? src.replace('.mp4', '-poster.webp') : undefined;
  const preview = cover ? src.replace('.webp', '-960.webp') : undefined;
  if (video) accessSync(join(ROOT, 'public', src));
  if (preview) accessSync(join(ROOT, 'public', preview));
  const caption = parseInline(text, ctx);
  const { width, height } = await sharp(join(ROOT, 'public', poster ?? src)).metadata();
  return { src, poster, preview, embed, width, height, alt: smartQuotes(alt), label, caption };
}

async function parsePage(file) {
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
      ctx.kind = type === 'cta' ? 'cta' : type === 'note' ? 'note' : 'inline';

      if (type === 'offering' || type === 'project') {
        const h = inner[0]?.match(HEADING);
        blocks.push({
          type,
          anchor: attrs.anchor ?? h?.[3] ?? null,
          docId: attrs.doc ?? null,
          title: h ? h[2].replace(/\*\*/g, '') : '',
          fields: parseFields(inner.slice(h ? 1 : 0), ctx),
        });
      } else if (type === 'media' || type === 'cover') {
        const cover = type === 'cover';
        if (!inner.length || (cover && inner.length !== 1)) throw new Error('Invalid media block in ' + file);
        const media = await Promise.all(inner.map(line => parseMedia(line, ctx, cover, inner.length > 1, attrs)));
        blocks.push({ type: 'media', media });
      } else if (type === 'meta') {
        blocks.push({ type, items: parseFields(inner, ctx) });
      } else if (type === 'sources') {
        blocks.push({ type, items: inner.map(parseSource) });
      } else if (type === 'cta') {
        const runs = parseInline(inner.join(' '), ctx);
        const separator = run => !run.link && /^[·•]$/.test(run.text.trim());
        const linkGroup = runs.length % 2 === 1 &&
          runs.every((run, i) => i % 2 ? separator(run) :
            run.link?.kind === 'internal' || run.link?.kind === 'external');
        if (linkGroup) {
          // Studio navigation uses cards. External resources and case studies
          // share a primary button with any follow-up links underneath.
          const cards = fm.kind !== 'case-study' && runs.some(run => run.link?.kind === 'internal');
          blocks.push({ type: cards ? 'link-cards' : 'project-cta', runs: runs.filter(run => !separator(run)) });
        } else {
          blocks.push({ type, attach: attrs.attach ?? null, runs });
        }
      } else if (type === 'cycle') {
        const steps = inner.map(line => {
          const [title, caption, ...paragraphs] = line.split('|').map(s => smartQuotes(s.trim()));
          if (!title || !caption || !paragraphs[0]) throw new Error('Invalid work step: ' + line);
          return { title, caption, paragraphs };
        });
        if (steps.length !== 3) throw new Error('The work ring needs one step per arrow (three in total).');
        blocks.push({ type, steps });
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

/* ---------------------------------------------------------- vertical layout */

/* Where every line of every page sits, decided here rather than read off the
 * browser, because a number computed here is the same number on every load
 * and in every viewport and a measurement is not. These rows are what the
 * frames are cut to, what the wires end on, and where the camera lands, so
 * they have to be permanent — and they have to be right.
 *
 * They are both, because this does not approximate the browser's line
 * breaking; it performs it. `scripts/font-metrics.mjs` reads the advance
 * widths and the kerning out of the same font files the stylesheet loads, and
 * the wrap below is the greedy break at spaces that every browser does. Set
 * against the rendered site it agrees exactly: 228 blocks across seven pages
 * and both measures, every one of them on the row this said it would be on.
 *
 * `d` is this layout's measure as a fraction of the base column, which is how
 * one body of prose has a desktop column and a phone column. The mounted node
 * still carries the row count as a `min-height` rather than a height, so a
 * page whose fonts failed to load lengthens its own column instead of
 * spilling out of it. */
/* The stylesheet, in the handful of numbers the wrap needs: the face, the
 * size, the letter-spacing and the column each kind of type is set in. It is
 * `app/canvas.css` read back as data and has to stay that — change the type
 * there and every row on every page moves, so change it here in the same
 * breath. Sizes are CSS pixels and letter-spacing is ems, both exactly as the
 * stylesheet gives them; `phone` is the size the narrow measure overrides to. */
const FONTS = join(ROOT, 'node_modules/@fontsource');
const woff = (family, file) => join(FONTS, family, 'files', file);
/* Both Unicode subsets of each face: the prose reaches into latin-ext for its
 * dashes and curly quotes, and a character the face has no glyph for would
 * otherwise be charged a fallback width. */
const sans = face(
  woff('instrument-sans', 'instrument-sans-latin-400-normal.woff'),
  woff('instrument-sans', 'instrument-sans-latin-ext-400-normal.woff'),
);
const serif = face(
  woff('instrument-serif', 'instrument-serif-latin-400-normal.woff'),
  woff('instrument-serif', 'instrument-serif-latin-ext-400-normal.woff'),
);
const italic = face(
  woff('instrument-serif', 'instrument-serif-latin-400-italic.woff'),
  woff('instrument-serif', 'instrument-serif-latin-ext-400-italic.woff'),
);
const mono = face(
  woff('dm-mono', 'dm-mono-latin-400-normal.woff'),
  woff('dm-mono', 'dm-mono-latin-ext-400-normal.woff'),
);

const TYPE = {
  eyebrow: { face: mono,   size: 12, ls: 0.14,   caps: true },
  h1:      { face: serif,  size: 40, ls: -0.028, phone: 32 },
  h2:      { face: serif,  size: 27, ls: -0.022 },
  h3:      { face: mono,   size: 13, ls: 0.1,    caps: true },
  lede:    { face: sans,   size: 21, ls: -0.014 },
  p:       { face: sans,   size: 18, ls: -0.009 },
  pull:    { face: italic, size: 24, ls: -0.02,  phone: 23, inset: 24 },
  caption: { face: sans,   size: 13, ls: -0.009, phone: 14 },
  cta:     { face: mono,   size: 13, ls: 0.08,   caps: true, gap: 18 },
  entry:   { face: serif,  size: 25, ls: -0.02 },
  label:   { face: mono,   size: 11, ls: 0.1,    caps: true },
  value:   { face: sans,   size: 16, ls: -0.009 },
  publication: { face: italic, size: 17, ls: -0.009 },
  detail:  { face: mono,   size: 12, ls: 0 },
  annotation: { face: sans, size: 13, ls: -0.009 },
};

/** A field's label column, and the gap between it and the value. */
const LABEL = 112;
const LABEL_GAP = 16;

/** One entry of `TYPE` as a font spec, at a given measure. */
function specFor(kind, d) {
  const t = TYPE[kind];
  const size = (d < 1 && t.phone) || t.size;
  return { face: t.face, size, letterSpacing: t.ls * size, uppercase: t.caps === true };
}

// Mixed faces share a line. Each citation also has a line of vertical
// padding, plus the annotation below the reference in its own smaller face.
function sourceRows(source, d) {
  const width = BASE * d - 36;
  let rows = 1;
  let used = 0;
  let space = 0;
  for (const { style, text } of source.runs) {
    const font = specFor(style === 'publication' || style === 'detail' ? style : 'value', d);
    for (const token of text.split(/(\s+|(?<=-))/).filter(Boolean)) {
      const advance = widthOf(token, font);
      if (!token.trim()) { space = advance; continue; }
      if (used && used + space + advance > width) { rows++; used = 0; }
      used += (used ? space : 0) + advance;
      space = 0;
    }
  }
  // One link wraps the whole reference, regardless of its final typeface.
  if (used + EXTERNAL_ICON_EM * TYPE.value.size > width) rows++;
  return rows + 1 + wrapLines(source.note, width, specFor('annotation', d));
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
  const phone = d < 1;
  // A fractional scale can turn 440 into 440.00000000000006, pushing a
  // picture that fits exactly on the grid onto one extra baseline.
  const column = Math.round(BASE * d);
  const own = measuredText(block.runs);
  const lines = (kind, text = own, width = column - (TYPE[kind].inset ?? 0)) =>
    wrapLines(text, width, specFor(kind, d));

  /* A field is a label beside a value that wraps. On the desktop measure the
   * two share a row, so the row is as tall as the taller of them — a long
   * label in a 112-pixel column takes two baselines beside a one-line value.
   * On the phone measure the label sits on its own baselines above the value
   * and hands the whole column back to it
   * (`.surface[data-measure='phone'] .field`). */
  const fieldRows = (list) =>
    (list ?? []).reduce((n, f) => {
      const value = Math.max(1, lines('value', measuredText(f.runs), phone ? column : column - LABEL - LABEL_GAP));
      const label = f.label ? Math.max(1, lines('label', f.label, phone ? column : LABEL)) : 0;
      return n + (phone ? label + value : Math.max(label, value));
    }, 0);

  /* A `cta` is a flex row of links with a fixed gap, not a sentence: it
   * breaks between its items and never inside one. */
  const ctaRows = () =>
    packLines(
      (block.runs ?? []).map((r) => measuredText([r]).trim()).filter(Boolean),
      TYPE.cta.gap,
      column,
      specFor('cta', d),
    );

  switch (block.type) {
    case 'eyebrow': return { rows: lines('eyebrow'), before: 0, after: 1 };
    case 'h1':      return { rows: lines('h1') * 2, before: 2, after: 1 };
    case 'h2':      return { rows: lines('h2'), before: 2, after: 1 };
    case 'h3':      return { rows: lines('h3'), before: 1, after: 0 };
    case 'lede':    return { rows: lines('lede'), before: 0, after: 1 };
    case 'pull':    return { rows: lines('pull'), before: 1, after: 1 };
    case 'cta':     return { rows: ctaRows(), before: 1, after: 1 };
    case 'link-cards': return {
      rows: (phone ? 2 : 5) + (block.runs.length > (phone ? 1 : 2) ? 1 : 0),
      before: 1, after: 1,
    };
    case 'project-cta': return {
      // Two lines for the button, then a gap and a line per follow-up.
      rows: (block.runs[0].link.kind === 'external' ? 2 : 1) + 2 * (block.runs.length - 1),
      before: 1, after: 1,
    };
    case 'clients': return { rows: 4, before: 0, after: 1 };
    case 'cycle': {
      // One shared panel with a baseline of padding on every side.
      const copy = Math.max(...block.steps.map(({ paragraphs }) =>
        paragraphs.reduce((sum, text) => sum + lines('p', text, column - 2 * LINE), paragraphs.length - 1)));
      return { rows: (phone ? 12 : 16) + copy + 2, before: 0, after: 1 };
    }
    case 'caption': return { rows: lines('caption'), before: 0, after: 1 };
    case 'media': {
      const first = block.media[0];
      const { width, rows } = mediaSize(first, column);
      // The stacked slides share a frame and reserve their longest caption.
      const caption = Math.max(...block.media.map(m => lines('caption', measuredText(m.caption), width)));
      const controls = first.poster || first.embed || block.media.length > 1 ? 2 : 0;
      return { rows: rows + caption + controls, before: 1, after: 1 };
    }
    case 'note':    return { rows: 0, before: 0, after: 0 };     // lives in the gutter
    case 'sources': return {
      rows: 2 + block.items.reduce((sum, source) => sum + sourceRows(source, d), 0),
      before: 0, after: 0,
    };
    case 'meta':    return { rows: fieldRows(block.items), before: 0, after: 1 };
    // An entry rules off above itself: a baseline of padding, then its
    // heading, then its fields.
    // The anchor for each offering is its position when selected. All
    // preceding rows are then closed, each three baselines tall.
    case 'offering': return { rows: 3, before: 0, after: 0 };
    case 'project': {
      const cover = block.media ? 1 + mediaSize(block.media[0], column).rows : 0;
      return { rows: 1 + lines('entry', block.title) + cover + fieldRows(block.fields), before: 1, after: 1 };
    }
    default:        return { rows: lines('p'), before: 0, after: 1 };
  }
}

/* Words, for the one place the number is wanted as prose rather than as
 * geometry: the build's own report on how much writing the site holds. */
// Keep link labels separate, but don't count punctuation after a NoWrap as a word.
const textOf = (runs) => (runs ?? []).map(r => r.link ? ` ${r.text} ` : r.text).join('');
const wordsIn = (text) => text.trim().split(/\s+/).filter(Boolean).length;

function countWords(block) {
  let text = textOf(block.runs);
  if (block.fields) text += ' ' + block.fields.map((f) => f.label + ' ' + textOf(f.runs)).join(' ');
  if (block.steps) text += ' ' + block.steps.map(s => [s.title, s.caption, ...s.paragraphs].join(' ')).join(' ');
  if (block.items) text += ' ' + block.items.map(i => runsToText(i.runs) + ' ' + (i.note ?? '')).join(' ');
  if (block.title) text += ' ' + block.title;
  if (block.type === 'media') text += ' ' + block.media.map(m => textOf(m.caption)).join(' ');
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
const parsed = await Promise.all(files.map(parsePage));

// Projects uses each study's opening image and its existing link on the map.
for (const { blocks } of parsed) {
  for (const entry of blocks.filter(b => b.type === 'project')) {
    const study = parsed.find(p => p.fm.slug === entry.anchor);
    entry.media = study?.blocks.find(b => b.media?.[0].preview)?.media;
  }
}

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

pages.forEach(typesetPageCopy);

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
      label: smartQuotes(link.label),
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
    const lastOffering = set.findLast((b) => b.type === 'offering');
    for (const b of set) {
      const box = blockBox(b, d);
      if (box.rows === 0) continue;             // gutter material costs the column nothing
      // Collapsed margins: the gap between two blocks is the larger of the
      // two, not their sum. The first block keeps its own, because the rule
      // and the padding above it stop that one collapsing out.
      rows += Math.max(prevAfter, box.before);
      const top = rows * LINE;
      rows += box.rows;
      // Exactly one panel is open in every variant of the accordion.
      if (b === lastOffering) rows += d < 1 ? 16 : 11;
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
