import type { Block, Field, Page, Run, Source } from '@/lib/graph';
import { pageHref, runsToText } from '@/lib/graph';
import { quoteEdges } from '@/lib/typography.mjs';
import { TrustedBy } from './trusted-by';
import { WorkCycle } from './work-cycle';

/**
 * The server and the interactive canvas render the same blocks. Real links
 * also work for crawlers, new tabs and readers with scripts disabled.
 */

function textWithClosingQuote(text: string, end: ReturnType<typeof quoteEdges>['end']) {
  if (!end) return text;
  const lastWord = text.match(/\S+(?=\s*$)/u);
  if (lastWord?.index === undefined) return text;
  return (
    <>
      {text.slice(0, lastWord.index)}
      <span data-hang-end={end}>{lastWord[0]}</span>
      {text.slice(lastWord.index + lastWord[0].length)}
    </>
  );
}

export function Copy({ text }: { text: string }) {
  const { start, end } = quoteEdges(text);
  return <span data-hang-start={start}>{textWithClosingQuote(text, end)}</span>;
}

function Runs({ runs = [], hang = true }: { runs?: Run[]; hang?: boolean }) {
  const { start, end } = hang ? quoteEdges(runsToText(runs)) : {};
  const first = start ? runs.findIndex((run) => run.text.trim()) : -1;
  const last = end ? runs.findLastIndex((run) => run.text.trim()) : -1;

  return (
    <>
      {runs.map((run, i) => {
        const hangingStart = i === first ? start : undefined;
        const content = textWithClosingQuote(run.text, i === last ? end : undefined);
        const link = run.link;
        if (!link) return <span key={i} data-hang-start={hangingStart}>{content}</span>;

        if (link.kind === 'internal') {
          const href = pageHref(link.pageId, link.anchor);
          return (
            <a
              key={i}
              className="link link-internal"
              href={href}
              data-edge-id={link.id}
              data-page={link.pageId}
              data-anchor={link.anchor ?? ''}
              data-hang-start={hangingStart}
            >
              {content}
            </a>
          );
        }
        if (link.kind === 'glossary') {
          return (
            <a key={i} className="link link-glossary" href={`#glossary-${link.term}`} data-hang-start={hangingStart}>
              {content}
            </a>
          );
        }
        return (
          <a
            key={i}
            className={`link link-${link.kind}`}
            href={link.href}
            data-hang-start={hangingStart}
            {...(link.kind === 'external'
              ? { target: '_blank', rel: 'noreferrer noopener' }
              : {})}
          >
            {content}
          </a>
        );
      })}
    </>
  );
}

function Fields({ fields, hang = true }: { fields: Field[]; hang?: boolean }) {
  return (
    <dl className="fields">
      {fields.map((field, i) => (
        <div className="field" key={i}>
          <dt><Copy text={field.label} /></dt>
          <dd>
            <Runs runs={field.runs} hang={hang} />
          </dd>
        </div>
      ))}
    </dl>
  );
}

const offeringLabels: Record<string, string> = {
  situation: 'The situation',
  what: 'The work',
  receive: 'What you get',
};

function moveBetweenOfferings(event: React.KeyboardEvent<HTMLButtonElement>) {
  const { key, currentTarget } = event;
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(key)) return;
  const headings = Array.from(currentTarget.closest('article')!.querySelectorAll<HTMLButtonElement>('.offering button'));
  const index = headings.indexOf(currentTarget);
  const next = key === 'Home' ? 0 : key === 'End' ? headings.length - 1
    : (index + (key === 'ArrowDown' ? 1 : -1) + headings.length) % headings.length;
  event.preventDefault();
  headings[next].focus({ preventScroll: true });
}

export function Offering({
  block, index, expanded, focused, onSelect,
}: {
  block: Block;
  index: number;
  expanded: boolean;
  focused: boolean;
  onSelect: (anchor: string) => void;
}) {
  const anchor = block.anchor!;
  const fields = (block.fields ?? []).flatMap(({ label, runs }) =>
    offeringLabels[label] ? [{ label: offeringLabels[label], runs }] : [],
  );
  const evidence = block.fields?.find((field) => field.label === 'evidence');
  const id = `offering-${anchor}`;
  return (
    <section
      className="offering"
      id={focused ? anchor : undefined}
      data-doc-id={block.docId ?? undefined}
      data-expanded={expanded}
    >
      <h3>
        <button
          type="button"
          id={`${id}-title`}
          aria-expanded={expanded}
          aria-disabled={expanded}
          aria-controls={id}
          onKeyDown={moveBetweenOfferings}
          onClick={() => { if (!expanded) onSelect(anchor); }}
        >
          <span className="offering-number" aria-hidden="true">
            {String(index + 1).padStart(2, '0')}
          </span>
          <span>{block.title}</span>
        </button>
      </h3>
      <div
        className="offering-detail"
        id={id}
        role="region"
        aria-labelledby={`${id}-title`}
      >
        <Fields fields={fields} hang={false} />
        <div className="offering-case">
          {evidence ? <Runs runs={evidence.runs} /> : 'No published case study yet'}
        </div>
      </div>
    </section>
  );
}

export function BlockView({ block, focused, width }: { block: Block; focused: boolean; width: number }) {
  // A heading name can occur on several pages (e.g. Build the Proof).
  // Only the current route owns the document fragment.
  const id = focused ? block.anchor ?? undefined : undefined;
  switch (block.type) {
    case 'eyebrow':
      return (
        <p className="eyebrow">
          <Runs runs={block.runs} />
        </p>
      );
    case 'h1':
      return (
        <h1 id={id} data-doc-id={block.docId ?? undefined}>
          <Runs runs={block.runs} />
        </h1>
      );
    case 'h2':
      return (
        <h2 id={id} data-doc-id={block.docId ?? undefined}>
          <Runs runs={block.runs} />
        </h2>
      );
    case 'h3':
      return (
        <h3 id={id} data-doc-id={block.docId ?? undefined}>
          <Runs runs={block.runs} />
        </h3>
      );
    case 'lede':
      return (
        <p className="lede">
          <Runs runs={block.runs} />
        </p>
      );
    case 'pull':
      return (
        <blockquote className="pull">
          <Runs runs={block.runs} />
        </blockquote>
      );
    case 'caption':
      return (
        <p className="caption">
          <Runs runs={block.runs} />
        </p>
      );
    case 'clients':
      return <TrustedBy names={runsToText(block.runs)} focused={focused} />;
    case 'cycle':
      return <WorkCycle phone={width < 720} steps={block.steps!} />;
    case 'cta':
      return (
        <nav className="cta" aria-label="Related">
          <Runs runs={block.runs} hang={false} />
        </nav>
      );
    case 'meta':
      return <Fields fields={(block.items ?? []) as Field[]} />;
    case 'sources':
      return (
        <ol className="sources" aria-label="Sources">
          {((block.items ?? []) as Source[]).map(({ href, runs, note }, i) => (
            <li key={href}>
              <span aria-hidden="true">{i + 1}</span>
              <div>
                <a href={href} target="_blank" rel="noreferrer noopener">
                  {runs.map(({ style, text }, j) => style === 'publication'
                    ? <cite key={j}>{text}</cite>
                    : <span key={j} className={'source-' + style}>{text}</span>)}
                </a>
                <p>{note}</p>
              </div>
            </li>
          ))}
        </ol>
      );
    case 'project':
      return (
        <section
          className={`entry entry-${block.type}`}
          id={id}
          data-doc-id={block.docId ?? undefined}
        >
          <h3><Copy text={block.title ?? ''} /></h3>
          <Fields fields={block.fields ?? []} />
        </section>
      );
    default:
      return (
        <p>
          <Runs runs={block.runs} />
        </p>
      );
  }
}

/** Citation apparatus, in the manner of a scholarly header. */
export function CitationBlock({ page }: { page: Page }) {
  const c = page.citation;
  const rows: [string, string | null][] = [
    ['Client', c.client],
    ['Offering', c.offering],
    ['Timescale', c.timescale],
    ['Stage', c.stage],
    ['Author', c.author],
    ['Updated', c.updated],
    ['Extent', `${c.words.toLocaleString('en-US')} words · ${c.readingMinutes} min`],
    ['Tab', page.tabId],
  ];
  return (
    <dl className="citation">
      {rows
        .filter(([, v]) => Boolean(v))
        .map(([k, v]) => (
          <div className="citation-row" key={k}>
            <dt>{k}</dt>
            <dd><Copy text={v ?? ''} /></dd>
          </div>
        ))}
    </dl>
  );
}

/** Gutter note — a scholion keyed to an anchor in the column. */
export function MarginNote({ block, index }: { block: Block; index: number }) {
  return (
    <aside className={`note note-${block.type}`} data-attach={block.attach ?? ''}>
      <span className="note-mark" aria-hidden="true">
        {index + 1}
      </span>
      <p><Runs runs={block.runs} /></p>
    </aside>
  );
}
