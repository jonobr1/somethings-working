import { useId, type ReactNode } from 'react';
import type { Icon } from '@phosphor-icons/react';
import { PaperPlaneTiltIcon } from '@phosphor-icons/react/dist/ssr/PaperPlaneTilt';
import { StackIcon } from '@phosphor-icons/react/dist/ssr/Stack';
import { ShapesIcon } from '@phosphor-icons/react/dist/ssr/Shapes';
import { UsersThreeIcon } from '@phosphor-icons/react/dist/ssr/UsersThree';
import { VectorThreeIcon } from '@phosphor-icons/react/dist/ssr/VectorThree';
import { TicketIcon } from '@phosphor-icons/react/dist/ssr/Ticket';
import { MaskHappyIcon } from '@phosphor-icons/react/dist/ssr/MaskHappy';
import { PenNibIcon } from '@phosphor-icons/react/dist/ssr/PenNib';
import { NewspaperIcon } from '@phosphor-icons/react/dist/ssr/Newspaper';
import { pageHref, type LinkTarget } from '@/lib/graph';
import { Marquee } from './marquee';

const destinations: Record<string, { icon: Icon; summary: string; color?: string }> = {
  contact: { icon: PaperPlaneTiltIcon, summary: 'Tell us who you want to reach.' },
  projects: { icon: StackIcon, summary: 'Explore three case studies.' },
  offerings: { icon: ShapesIcon, summary: 'Compare five ways to start.' },
  about: { icon: UsersThreeIcon, summary: 'Meet founder Jono Brandel.' },
  'about#where-do-you-start': { icon: UsersThreeIcon, summary: 'See how we develop ideas.' },
  'https://jonofyi.substack.com/': {
    icon: NewspaperIcon,
    summary: 'Read Jono’s studio notes.',
    color: '#b7430b',
  },
  'miami-city-ballet': { icon: MaskHappyIcon, summary: 'Imagine Swan Lake beyond the stage.' },
  dataland: { icon: VectorThreeIcon, summary: 'Explore Living Encyclopedia.' },
  'dataland#connect-the-visit-afterward': { icon: VectorThreeIcon, summary: 'Follow a visit from kiosk to printed shirt.' },
  'dataland#emerging-technology-survey': { icon: TicketIcon, summary: 'See how Dataland chose a ticketing system.' },
  'write-with-open-access': { icon: PenNibIcon, summary: 'Find Smithsonian objects as you write.' },
};

export function cardColor(link: LinkTarget | undefined, colors: ReadonlyMap<string, string>) {
  if (link?.kind === 'internal') return colors.get(link.pageId);
  if (link && 'href' in link) return destinations[link.href]?.color;
}

// The incoming text uses the same slide as the project button. Only the
// original label contributes to the accessible name and the map preview.
function CardText({ children }: { children: ReactNode }) {
  return (
    <>
      <span className="card-label">{children}</span>
      <span className="card-hover" aria-hidden="true">{children}</span>
    </>
  );
}

export function ContentLink({ link, cardColors, hangStart, marquee, coverLabel, children }: {
  link: Exclude<LinkTarget, { kind: 'glossary' }>;
  cardColors?: ReadonlyMap<string, string>;
  hangStart?: string;
  marquee?: boolean;
  coverLabel?: string;
  children: ReactNode;
}) {
  const id = useId();
  const target = link.kind === 'internal' ? {
    href: pageHref(link.pageId, link.anchor),
    'data-edge-id': link.id,
    'data-page': link.pageId,
    'data-anchor': link.anchor ?? '',
  } : link.kind === 'external'
    ? { href: link.href, target: '_blank', rel: 'noreferrer noopener' }
    : { href: link.href };
  const card = cardColors && (link.kind === 'internal'
    ? destinations[`${link.pageId}#${link.anchor}`] ?? destinations[link.pageId]
    : destinations[link.href]);
  if (coverLabel) {
    return <a {...target} className="project-cover" data-media-link aria-label={coverLabel} draggable={false}>{children}</a>;
  }
  if (!card) {
    return <a {...target} className={`link link-${link.kind}`} data-hang-start={hangStart}>{children}</a>;
  }

  const color = cardColor(link, cardColors);
  const Mark = card.icon;
  const title = <CardText>{children}</CardText>;
  return (
    <a
      {...target}
      className="link-card"
      style={{ ['--destination' as string]: color }}
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-description`}
    >
      <span className="card-icon" aria-hidden="true"><Mark size={21} weight="fill" /></span>
      <span className="card-title" id={`${id}-title`}>
        {marquee ? <Marquee>{title}</Marquee> : title}
      </span>
      <span className="card-description" id={`${id}-description`}>
        <CardText>{card.summary}</CardText>
      </span>
    </a>
  );
}
