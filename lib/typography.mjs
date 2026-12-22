/**
 * Set English prose punctuation without changing text offsets. Real prime marks
 * following digits can still stand for units, as in 5′ 10″.
 * @param {string} text
 */
export function smartQuotes(text) {
  let result = '';
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (!"'\"′″".includes(char)) {
      result += char;
      continue;
    }

    const before = result.at(-1) ?? '';
    if ((char === '′' || char === '″') && /\d/.test(before)) {
      result += char;
      continue;
    }

    const opens = (!before || /[\s([{—–“‘]/u.test(before)) && /\S/u.test(text[i + 1] ?? '');
    if (char === '"' || char === '″') {
      result += opens ? '“' : '”';
    } else {
      const decade = /^\d{2}s\b/u.test(text.slice(i + 1));
      result += opens && !decade ? '‘' : '’';
    }
  }
  return result;
}

/**
 * @param {string} text
 * @returns {{ start?: 'single' | 'double', end?: 'single' | 'double' }}
 */
export function quoteEdges(text) {
  const copy = text.trim();
  const start = copy.startsWith('“') ? 'double' : copy.startsWith('‘') ? 'single' : undefined;
  if (copy.endsWith('”')) return { start, end: 'double' };
  // A final apostrophe only hangs when it closes a single quotation.
  const singleClose = /‘(?:[^‘’]|(?<=\p{L})’(?=\p{L}))*’$/u.test(copy);
  return { start, end: singleClose ? 'single' : undefined };
}

/** Apply punctuation to display copy. Link destinations and IDs stay as authored.
 * @param {import('./graph').Page} page
 */
export function typesetPageCopy(page) {
  page.title = smartQuotes(page.title);
  page.shortTitle = smartQuotes(page.shortTitle);

  for (const key of /** @type {const} */ (['author', 'client', 'offering', 'timescale', 'stage'])) {
    const value = page.citation[key];
    if (value) page.citation[key] = smartQuotes(value);
  }

  for (const block of page.blocks) {
    if (block.title) block.title = smartQuotes(block.title);
    if (block.runs) typesetRuns(block.runs);
    for (const frame of block.media ?? []) typesetRuns(frame.caption);
    for (const item of [...(block.fields ?? []), ...(block.items ?? [])]) {
      if ('label' in item) item.label = smartQuotes(item.label);
      typesetRuns(item.runs);
    }
  }
}

/** Quotes can begin or end across the boundary of a linked phrase.
 * @param {import('./graph').Run[]} runs
 */
function typesetRuns(runs) {
  const copy = smartQuotes(runs.map(({ text }) => text).join(''));
  let offset = 0;
  for (const run of runs) {
    const end = offset + run.text.length;
    run.text = copy.slice(offset, end);
    offset = end;
  }
}
