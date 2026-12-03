import type { Block, Field, Page, Run } from '@/lib/graph';

/**
 * One renderer for both surfaces: the canvas mounts these inside the
 * transformed surface, and /[slug] server-renders the same tree as a plain
 * document. Internal links are real <a href> so a crawler follows them; the
 * canvas intercepts them by their data attributes and flies instead.
 */

function Runs({ runs }: { runs: Run[] | undefined }) {
  return (
    <>
      {(runs ?? []).map((run, i) => {
        const link = run.link;
        if (!link) return <span key={i}>{run.text}</span>;

        if (link.kind === 'internal') {
          const href = `/${link.pageId}${link.anchor ? `#${link.anchor}` : ''}`;
          return (
            <a
              key={i}
              className="link link-internal"
              href={href}
              data-edge-id={link.id}
              data-page={link.pageId}
              data-anchor={link.anchor ?? ''}
            >
              {run.text}
            </a>
          );
        }
        if (link.kind === 'glossary') {
          return (
            <a key={i} className="link link-glossary" href={`#glossary-${link.term}`}>
              {run.text}
            </a>
          );
        }
        return (
          <a
            key={i}
            className={`link link-${link.kind}`}
            href={link.href}
            {...(link.kind === 'external'
              ? { target: '_blank', rel: 'noreferrer noopener' }
              : {})}
          >
            {run.text}
          </a>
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
          <dt>{field.label}</dt>
          <dd>
            <Runs runs={field.runs} />
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function BlockView({ block }: { block: Block }) {
  switch (block.type) {
    case 'eyebrow':
      return (
        <p className="eyebrow">
          <Runs runs={block.runs} />
        </p>
      );
    case 'h1':
      return (
        <h1 id={block.anchor ?? undefined} data-doc-id={block.docId ?? undefined}>
          <Runs runs={block.runs} />
        </h1>
      );
    case 'h2':
      return (
        <h2 id={block.anchor ?? undefined} data-doc-id={block.docId ?? undefined}>
          <Runs runs={block.runs} />
        </h2>
      );
    case 'h3':
      return (
        <h3 id={block.anchor ?? undefined} data-doc-id={block.docId ?? undefined}>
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
    case 'cta':
      return (
        <nav className="cta" aria-label="Related">
          <Runs runs={block.runs} />
        </nav>
      );
    case 'meta':
      return <Fields fields={(block.items ?? []) as Field[]} />;
    case 'sources':
      return (
        <ol className="sources">
          {(block.items ?? []).map((item, i) => (
            <li key={i}>
              <Runs runs={(item as { runs: Run[] }).runs} />
            </li>
          ))}
        </ol>
      );
    case 'offering':
    case 'project':
      return (
        <section
          className={`entry entry-${block.type}`}
          id={block.anchor ?? undefined}
          data-doc-id={block.docId ?? undefined}
        >
          <h3>{block.title}</h3>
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
            <dd>{v}</dd>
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
      {block.type === 'sources' ? (
        <>
          <p className="note-label">Sources</p>
          <ol className="sources">
            {(block.items ?? []).map((item, i) => (
              <li key={i}>
                <Runs runs={(item as { runs: Run[] }).runs} />
              </li>
            ))}
          </ol>
        </>
      ) : (
        <p>
          <Runs runs={block.runs} />
        </p>
      )}
    </aside>
  );
}
