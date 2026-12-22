/**
 * Advance widths, read out of the font files the site itself loads.
 *
 * The page geometry is baked at build time, which means the build has to know
 * how wide a line of type will come out before a browser has ever set it. The
 * honest way to know that is to ask the font: every glyph carries an advance
 * width, and a line of text is the sum of its glyphs' advances plus whatever
 * letter-spacing the CSS adds. The `@fontsource` packages ship the same faces
 * the stylesheet asks for, in WOFF — which is a plain SFNT with each table
 * zlib-deflated — so the numbers below come from the identical binaries the
 * browser downloads, and they go stale only if the font packages change, at
 * which point the next build reads the new ones.
 *
 * Kerning is read too, out of the GPOS table's `kern` feature. It is not a
 * refinement that could be skipped: advances alone come out between a tenth
 * of a percent and nearly two percent wide in these faces, which on a
 * 720-pixel column is enough to push a word to the next line that the browser
 * keeps on this one — and a line miscounted is every row below it on the page
 * in the wrong place.
 */

import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { quoteEdges } from '../lib/typography.mjs';

/** The tables of a WOFF file, decompressed, by four-character tag. */
function woffTables(path) {
  const f = readFileSync(path);
  if (f.toString('ascii', 0, 4) !== 'wOFF') throw new Error(`${path} is not a WOFF file`);
  const out = {};
  const numTables = f.readUInt16BE(12);
  for (let i = 0, o = 44; i < numTables; i++, o += 20) {
    const tag = f.toString('ascii', o, o + 4);
    const offset = f.readUInt32BE(o + 4);
    const compLength = f.readUInt32BE(o + 8);
    const origLength = f.readUInt32BE(o + 12);
    const raw = f.subarray(offset, offset + compLength);
    out[tag] = compLength < origLength ? inflateSync(raw) : raw;
  }
  return out;
}

/** Character code → glyph id, from a format 4 cmap subtable. */
function cmapFormat4(t, base) {
  const segCount = t.readUInt16BE(base + 6) / 2;
  const end = base + 14;
  const start = end + segCount * 2 + 2;
  const delta = start + segCount * 2;
  const range = delta + segCount * 2;
  const map = new Map();
  for (let s = 0; s < segCount; s++) {
    const lo = t.readUInt16BE(start + s * 2);
    const hi = t.readUInt16BE(end + s * 2);
    if (lo > hi || hi === 0xffff) continue;
    const d = t.readInt16BE(delta + s * 2);
    const ro = t.readUInt16BE(range + s * 2);
    for (let c = lo; c <= hi; c++) {
      let g;
      if (ro === 0) g = (c + d) & 0xffff;
      else {
        const at = range + s * 2 + ro + (c - lo) * 2;
        if (at + 1 >= t.length) continue;
        g = t.readUInt16BE(at);
        if (g !== 0) g = (g + d) & 0xffff;
      }
      if (g) map.set(c, g);
    }
  }
  return map;
}

function charToGlyph(cmap) {
  const n = cmap.readUInt16BE(2);
  let best = null;
  for (let i = 0, o = 4; i < n; i++, o += 8) {
    const platform = cmap.readUInt16BE(o);
    const encoding = cmap.readUInt16BE(o + 2);
    const offset = cmap.readUInt32BE(o + 4);
    if (cmap.readUInt16BE(offset) !== 4) continue;          // only format 4 here
    const unicode = platform === 3 ? encoding === 1 : platform === 0;
    if (unicode) best = offset;
  }
  if (best === null) throw new Error('no Unicode format 4 cmap subtable');
  return cmapFormat4(cmap, best);
}

/**
 * One face's advance widths, in ems.
 *
 * A face is given as several files because `@fontsource` splits a family by
 * Unicode subset — latin, latin-ext — and the prose uses characters from
 * both. They are merged in the order given, first file wins.
 */
export function face(...paths) {
  /* Each file is its own face as far as the tables go: a subset font numbers
   * its glyphs from scratch, so a glyph id only means anything beside the
   * file it came from, and a kerning pair only applies when both characters
   * are set from the same file. In practice they are — the second file holds
   * dashes and curly quotes, which kern with nothing. */
  const subs = [];
  const widths = new Map();
  const glyphs = new Map();
  for (const path of paths) {
    const t = woffTables(path);
    const unitsPerEm = t.head.readUInt16BE(18);
    const numberOfHMetrics = t.hhea.readUInt16BE(34);
    const advance = (glyph) =>
      t.hmtx.readUInt16BE(Math.min(glyph, numberOfHMetrics - 1) * 4) / unitsPerEm;
    const sub = subs.length;
    subs.push({ unitsPerEm, pairs: kerning(t.GPOS) });
    for (const [code, glyph] of charToGlyph(t.cmap)) {
      if (widths.has(code)) continue;
      widths.set(code, advance(glyph));
      glyphs.set(code, [sub, glyph]);
    }
  }
  // Anything no file has a glyph for is set in a fallback face this cannot
  // read. A lowercase "n" is a fair stand-in for the average character.
  const fallback = widths.get(0x6e) ?? 0.5;
  return { subs, widths, glyphs, fallback };
}

/* ------------------------------------------------------------------ kerning */

/** A coverage table as glyph id → coverage index. */
function coverage(t, at) {
  const map = new Map();
  const format = t.readUInt16BE(at);
  if (format === 1) {
    const n = t.readUInt16BE(at + 2);
    for (let i = 0; i < n; i++) map.set(t.readUInt16BE(at + 4 + i * 2), i);
  } else if (format === 2) {
    const n = t.readUInt16BE(at + 2);
    for (let i = 0, o = at + 4; i < n; i++, o += 6) {
      const start = t.readUInt16BE(o);
      const end = t.readUInt16BE(o + 2);
      const index = t.readUInt16BE(o + 4);
      for (let g = start; g <= end; g++) map.set(g, index + g - start);
    }
  }
  return map;
}

/** A class definition table as glyph id → class (absent means class 0). */
function classDef(t, at) {
  const map = new Map();
  const format = t.readUInt16BE(at);
  if (format === 1) {
    const start = t.readUInt16BE(at + 2);
    const n = t.readUInt16BE(at + 4);
    for (let i = 0; i < n; i++) map.set(start + i, t.readUInt16BE(at + 6 + i * 2));
  } else if (format === 2) {
    const n = t.readUInt16BE(at + 2);
    for (let i = 0, o = at + 4; i < n; i++, o += 6) {
      const start = t.readUInt16BE(o);
      const end = t.readUInt16BE(o + 2);
      const cls = t.readUInt16BE(o + 4);
      for (let g = start; g <= end; g++) map.set(g, cls);
    }
  }
  return map;
}

/** Bytes a ValueRecord occupies, and the offset of its x-advance within it. */
function valueRecord(format) {
  let size = 0;
  let xAdvance = -1;
  for (let bit = 0; bit < 8; bit++) {
    if (!(format & (1 << bit))) continue;
    if (bit === 2) xAdvance = size;                 // 0x0004: XAdvance
    size += 2;
  }
  return { size, xAdvance };
}

/**
 * One PairPos subtable's adjustments, into `pairs`.
 *
 * `seen` and `rows` carry the subtable precedence inside a lookup. A shaper
 * tries the subtables in order and takes the first one that *applies* to the
 * pair in front of it — and applying includes applying a zero. A format 1
 * subtable applies only to the pairs it actually lists, so `seen` claims
 * those pair by pair; a format 2 subtable classifies every glyph and so
 * applies to the whole row of pairs beginning with a glyph in its coverage,
 * which `rows` claims outright. Merging the subtables instead put a kerned
 * "ro" in text the browser sets flat, and skipping their zeros threw away
 * most of the kerning in the face.
 */
function pairPos(t, at, pairs, seen, rows) {
  const format = t.readUInt16BE(at);
  const cover = coverage(t, at + t.readUInt16BE(at + 2));
  const v1 = valueRecord(t.readUInt16BE(at + 4));
  const v2 = valueRecord(t.readUInt16BE(at + 6));
  if (v1.xAdvance < 0) return;                     // nothing here that moves a pen

  if (format === 1) {
    for (const [left, index] of cover) {
      if (rows.has(left)) continue;
      const set = at + t.readUInt16BE(at + 10 + index * 2);
      const count = t.readUInt16BE(set);
      for (let k = 0, o = set + 2; k < count; k++, o += 2 + v1.size + v2.size) {
        const key = left * 65536 + t.readUInt16BE(o);
        if (seen.has(key)) continue;
        seen.add(key);
        const dx = t.readInt16BE(o + 2 + v1.xAdvance);
        if (dx) pairs.set(key, dx);
      }
    }
    return;
  }

  if (format !== 2) return;
  const c1 = classDef(t, at + t.readUInt16BE(at + 8));
  const c2 = classDef(t, at + t.readUInt16BE(at + 10));
  const class1Count = t.readUInt16BE(at + 12);
  const class2Count = t.readUInt16BE(at + 14);
  const stride = v1.size + v2.size;
  const grid = at + 16;
  // The glyphs of each right-hand class, so a class pair can be written out
  // as the glyph pairs it stands for.
  const byClass2 = new Map();
  for (const [glyph, cls] of c2) {
    if (!byClass2.has(cls)) byClass2.set(cls, []);
    byClass2.get(cls).push(glyph);
  }
  for (const [left] of cover) {
    if (rows.has(left)) continue;
    rows.add(left);
    const a = c1.get(left) ?? 0;
    if (a >= class1Count) continue;
    for (let b = 0; b < class2Count; b++) {
      const dx = t.readInt16BE(grid + (a * class2Count + b) * stride + v1.xAdvance);
      if (!dx) continue;
      for (const right of byClass2.get(b) ?? []) {
        const key = left * 65536 + right;
        if (seen.has(key)) continue;
        seen.add(key);
        pairs.set(key, dx);
      }
    }
  }
}

/** The `kern` feature's pair adjustments, as (glyph, glyph) → font units. */
function kerning(gpos) {
  const pairs = new Map();
  if (!gpos) return pairs;
  const featureList = gpos.readUInt16BE(6);
  const lookupList = gpos.readUInt16BE(8);

  const wanted = new Set();
  const featureCount = gpos.readUInt16BE(featureList);
  for (let i = 0, o = featureList + 2; i < featureCount; i++, o += 6) {
    if (gpos.toString('ascii', o, o + 4) !== 'kern') continue;
    const feature = featureList + gpos.readUInt16BE(o + 4);
    const n = gpos.readUInt16BE(feature + 2);
    for (let k = 0; k < n; k++) wanted.add(gpos.readUInt16BE(feature + 4 + k * 2));
  }

  for (const index of wanted) {
    const lookup = lookupList + gpos.readUInt16BE(lookupList + 2 + index * 2);
    const type = gpos.readUInt16BE(lookup);
    const subTables = gpos.readUInt16BE(lookup + 4);
    // Precedence is a matter of subtable order inside one lookup. Separate
    // lookups each apply in turn, so each starts its claims over and their
    // adjustments add.
    const local = new Map();
    const seen = new Set();
    const rows = new Set();
    for (let i = 0; i < subTables; i++) {
      const at = lookup + gpos.readUInt16BE(lookup + 6 + i * 2);
      if (type === 2) pairPos(gpos, at, local, seen, rows);
      // An extension subtable is the same thing behind a 32-bit offset, which
      // is how a large feature escapes the 16-bit offsets around it.
      else if (type === 9 && gpos.readUInt16BE(at + 2) === 2) {
        pairPos(gpos, at + gpos.readUInt32BE(at + 4), local, seen, rows);
      }
    }
    for (const [key, dx] of local) pairs.set(key, (pairs.get(key) ?? 0) + dx);
  }
  return pairs;
}

/* ----------------------------------------------------------------- measuring */

/* A spec is one piece of the stylesheet, in CSS terms: `{ face, size,
 * letterSpacing, uppercase }`. Letter-spacing is CSS letter-spacing, which is
 * added after every character including the last one on a line, so it is part
 * of each character's own width rather than something applied between them. */

// The object replacement character represents a non-text inline box during
// measurement only. Match the padding on inline .external-icon in canvas.css.
export const EXTERNAL_ICON = '\uFFFC';
export const EXTERNAL_ICON_EM = 0.9;

/** The width of one unbroken line of text, in CSS pixels. */
export function widthOf(text, spec) {
  const s = spec.uppercase ? text.toUpperCase() : text;
  const f = spec.face;
  const ls = spec.letterSpacing ?? 0;
  let w = 0;
  let prev = null;
  for (const ch of s) {
    if (ch === EXTERNAL_ICON) {
      w += EXTERNAL_ICON_EM * spec.size;
      prev = null;
      continue;
    }
    const code = ch.codePointAt(0);
    w += (f.widths.get(code) ?? f.fallback) * spec.size + ls;
    const at = f.glyphs.get(code) ?? null;
    if (prev && at && prev[0] === at[0]) {
      const sub = f.subs[at[0]];
      const dx = sub.pairs.get(prev[1] * 65536 + at[1]);
      if (dx) w += (dx / sub.unitsPerEm) * spec.size;
    }
    prev = at;
  }
  return w;
}

/**
 * Lines a string needs in a column, wrapped the way a browser wraps it:
 * greedily, breaking at spaces or after hyphens.
 *
 * The candidate line is measured whole rather than word by word, because
 * kerning crosses the join: what a line holds depends on the pairs it makes,
 * and the space is a glyph that kerns like any other.
 */
export function wrapLines(text, width, spec) {
  const copy = text.trim().replace(/[ \t\r\n]+/g, ' ');
  if (!copy) return 0;
  // Keep the leading space with the next word. A break inside a hyphenated
  // compound doesn't introduce one when both parts fit on the same line.
  // Restore ordinary glyph widths after finding breaks outside NoWrap runs.
  const words = copy.split(/(?<=\S)(?= )|(?<=-)(?=\S)/)
    .map(word => word.replaceAll('\u00a0', ' ').replaceAll('\u2011', '-'));
  const { start, end } = quoteEdges(copy);
  // Match the inline margins in canvas.css: hang just the glyph advance.
  const tracking = spec.letterSpacing ?? 0;
  const startOverhang = start ? widthOf(copy[0], spec) - tracking : 0;
  const endOverhang = end ? widthOf(copy.at(-1), spec) - tracking : 0;
  let lines = 1;
  let line = '';
  for (const [index, word] of words.entries()) {
    if (!line) { line = word; continue; }
    const next = line + word;
    const overhang = (lines === 1 ? startOverhang : 0) + (index === words.length - 1 ? endOverhang : 0);
    if (widthOf(next, spec) - overhang <= width) line = next;
    else { lines++; line = word.trimStart(); }
  }
  return lines;
}

/**
 * Lines a row of fixed items needs — a flex row with a gap, which breaks
 * between its items and never inside one.
 */
export function packLines(items, gap, width, spec) {
  let lines = 1;
  let used = 0;
  for (const item of items) {
    const w = widthOf(item, spec);
    if (used === 0) used = w;
    else if (used + gap + w <= width) used += gap + w;
    else { lines++; used = w; }
  }
  return Math.max(1, lines);
}
