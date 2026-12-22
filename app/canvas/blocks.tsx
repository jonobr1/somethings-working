import { Fragment, useId } from 'react';
import { ArrowRightIcon } from '@phosphor-icons/react/dist/ssr/ArrowRight';
import type { Block, Field, Media, Page, Run, Source } from '@/lib/graph';
import { runsToText } from '@/lib/graph';
import { mediaSize } from '@/lib/media.mjs';
import { quoteEdges } from '@/lib/typography.mjs';
import { TrustedBy } from './trusted-by';
import { WorkCycle } from './work-cycle';
import { InteractiveHoverButton } from './interactive-hover-button';
import { ExternalIcon } from './external-icon';
import { cardColor, ContentLink } from './content-link';
import { CardCarousel } from './card-carousel';
import { Clip } from './clip';
import { HostedMedia } from './hosted-media';
import { NoWrap } from './no-wrap';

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

type PageColors = ReadonlyMap<string, string>;

function Runs({ runs = [], hang = true, primaryButton = false, cardColors, marquee }: {
  runs?: Run[];
  hang?: boolean;
  primaryButton?: boolean;
  cardColors?: PageColors;
  marquee?: boolean;
}) {
  const { start, end } = hang ? quoteEdges(runsToText(runs)) : {};
  const first = start ? runs.findIndex((run) => run.text.trim()) : -1;
  const last = end ? runs.findLastIndex((run) => run.text.trim()) : -1;

  return (
    <>
      {runs.map((run, i) => {
        const hangingStart = i === first ? start : undefined;
        const text = textWithClosingQuote(run.text, i === last ? end : undefined);
        const content = run.noWrap ? <NoWrap>{text}</NoWrap> : text;
        const link = run.link;
        if (!link) return <span key={i} data-hang-start={hangingStart}>{content}</span>;
        if (primaryButton && i === 0 && link.kind === 'external') {
          return <InteractiveHoverButton key={i} href={link.href}>{run.text}</InteractiveHoverButton>;
        }

        if (link.kind === 'glossary') {
          return (
            <a key={i} className="link link-glossary" href={`#glossary-${link.term}`} data-hang-start={hangingStart}>
              {content}
            </a>
          );
        }
        return (
          <ContentLink key={i} link={link} cardColors={cardColors} hangStart={hangingStart} marquee={marquee}>
            {content}
          </ContentLink>
        );
      })}
    </>
  );
}

function Fields({ fields }: { fields: Field[] }) {
  return (
    <dl className="fields">
      {fields.map((field, i) => (
        <div className="field" key={i}>
          <dt><Copy text={field.label} /></dt>
          <dd>
            <Runs runs={field.runs} />
          </dd>
        </div>
      ))}
    </dl>
  );
}

function Picture({ frame, width, sequence }: { frame: Media; width: number; sequence?: boolean }) {
  return (
    <img
      className="media-art"
      src={frame.preview ?? frame.src}
      srcSet={frame.preview ? `${frame.preview} 960w, ${frame.src} ${frame.width}w` : undefined}
      sizes={frame.preview ? `${width}px` : undefined}
      width={frame.width}
      height={frame.height}
      alt={frame.alt}
      loading="lazy"
      decoding={sequence ? 'sync' : 'async'}
      draggable={false}
    />
  );
}

function Figure({ frames, width, focused }: { frames: Media[]; width: number; focused: boolean }) {
  const group = useId();
  const size = mediaSize(frames[0], width);
  const sequence = frames.length > 1;
  return (
    <div
      className={sequence ? 'media-sequence' : 'media-single'}
      style={{
        maxWidth: size.width,
        ['--media-rows' as string]: size.rows,
        gridTemplateColumns: sequence ? `repeat(${frames.length}, minmax(0, 1fr))` : undefined,
      }}
      role={sequence ? 'group' : undefined}
      aria-label={sequence ? 'Image sequence' : undefined}
    >
      {frames.map((frame, index) => (
        <Fragment key={frame.src}>
          {sequence && (
            <label style={{ gridColumn: index + 1 }}>
              <input type="radio" name={group} defaultChecked={!index} aria-describedby={`${group}-${index}`} />
              {frame.label}
            </label>
          )}
          <figure>
            {frame.embed ? (
              <HostedMedia embed={frame.embed} label={frame.label!} focused={focused}>
                <Picture frame={frame} width={size.width} />
              </HostedMedia>
            ) : frame.poster ? <Clip frame={frame} focused={focused} /> : (
              <div className="media-plate"><Picture frame={frame} width={size.width} sequence={sequence} /></div>
            )}
            <figcaption id={`${group}-${index}`}><Runs runs={frame.caption} /></figcaption>
          </figure>
        </Fragment>
      ))}
    </div>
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
  block, index, expanded, focused, onSelect, colors,
}: {
  block: Block;
  colors: PageColors;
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
        <Fields fields={fields} />
        <div className="offering-case">
          {evidence ? <Runs runs={evidence.runs} cardColors={colors} marquee /> : 'No published case study yet'}
        </div>
      </div>
    </section>
  );
}

export function BlockView({ block, focused, width, colors }: {
  block: Block;
  focused: boolean;
  width: number;
  colors: PageColors;
}) {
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
    case 'h1': {
      const heading = (
        <h1 id={id} data-doc-id={block.docId ?? undefined}>
          <Runs runs={block.runs} />
        </h1>
      );
      if (block.anchor !== 'our-founder') return heading;
      return (
        <div className="founder-heading">
          {heading}
          <a href="https://www.instagram.com/jonofyi/" target="_blank" rel="noreferrer noopener" draggable={false}>
            <img src="/media/about/jono-brandel.jpg" width={54} height={54} alt="Jono Brandel on Instagram" draggable={false} />
            <ExternalIcon />
          </a>
        </div>
      );
    }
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
    case 'media':
      return <Figure frames={block.media!} width={width} focused={focused} />;
    case 'clients':
      return <TrustedBy names={runsToText(block.runs)} focused={focused} />;
    case 'cycle':
      return <WorkCycle phone={width < 720} steps={block.steps!} />;
    case 'link-cards': {
      const runs = block.runs ?? [];
      const capacity = width < 720 ? 1 : 2;
      if (runs.length > capacity) {
        const cards = runs.map(run => ({
          label: run.text,
          color: cardColor(run.link, colors),
          content: <Runs runs={[run]} hang={false} cardColors={colors} />,
        }));
        return <CardCarousel cards={cards} capacity={capacity} focused={focused} />;
      }
      return (
        <nav className="cta link-cards" aria-label="Related">
          <Runs runs={runs} hang={false} cardColors={colors} />
        </nav>
      );
    }
    case 'project-cta':
    case 'cta':
      return (
        <nav className="cta" aria-label="Related">
          <Runs runs={block.runs} hang={false} primaryButton={block.type === 'project-cta'} />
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
                  <ExternalIcon />
                </a>
                <p>{note}</p>
              </div>
            </li>
          ))}
        </ol>
      );
    case 'project': {
      const cover = block.media?.[0];
      const study = block.fields?.find(field => field.label === 'study')?.runs[0];
      const link = study?.link?.kind === 'internal' ? study.link : null;
      const title = <Copy text={block.title ?? ''} />;
      const picture = cover && <Picture frame={cover} width={width} />;
      return (
        <section
          className={`entry entry-${block.type}`}
          id={id}
          data-doc-id={block.docId ?? undefined}
        >
          <h3>
            {cover && link ? (
              <ContentLink link={link}>{title}<ArrowRightIcon size={22} aria-hidden="true" /></ContentLink>
            ) : title}
          </h3>
          {cover && (
            <div className="media-plate" style={{ ['--media-rows' as string]: mediaSize(cover, width).rows }}>
              {link ? <ContentLink link={link} coverLabel={study?.text}>{picture}</ContentLink> : picture}
            </div>
          )}
          <Fields fields={block.fields ?? []} />
        </section>
      );
    }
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
