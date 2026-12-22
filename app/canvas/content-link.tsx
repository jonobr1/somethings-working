import { useId, type ReactNode } from 'react';
import type { Icon } from '@phosphor-icons/react';
import { PaperPlaneTiltIcon } from '@phosphor-icons/react/dist/ssr/PaperPlaneTilt';
import { StackIcon } from '@phosphor-icons/react/dist/ssr/Stack';
import { ShapesIcon } from '@phosphor-icons/react/dist/ssr/Shapes';
import { UsersThreeIcon } from '@phosphor-icons/react/dist/ssr/UsersThree';
import { CubeIcon } from '@phosphor-icons/react/dist/ssr/Cube';
import { MaskHappyIcon } from '@phosphor-icons/react/dist/ssr/MaskHappy';
import { PenNibIcon } from '@phosphor-icons/react/dist/ssr/PenNib';
import { NewspaperIcon } from '@phosphor-icons/react/dist/ssr/Newspaper';
import { pageHref, type LinkTarget } from '@/lib/graph';

const destinations: Record<string, { icon: Icon; summary: string; color?: string }> = {
  contact: { icon: PaperPlaneTiltIcon, summary: 'Tell us about an idea or a question you’re working through.' },
  projects: { icon: StackIcon, summary: 'See what we made for two museums and a ballet company.' },
  offerings: { icon: ShapesIcon, summary: 'Compare five ways to work with the studio.' },
  about: { icon: UsersThreeIcon, summary: 'Meet Jono Brandel and see how the studio works.' },
  'about#where-do-you-start': { icon: UsersThreeIcon, summary: 'See how we turn questions into working prototypes.' },
  'https://jonofyi.substack.com/': {
    icon: NewspaperIcon,
    summary: 'Read Jono’s notes on design and code.',
    color: '#b7430b',
  },
  'miami-city-ballet': { icon: MaskHappyIcon, summary: 'See how Swan Lake could move beyond the stage.' },
  dataland: { icon: CubeIcon, summary: 'Explore the prototype for Dataland’s Living Encyclopedia.' },
  'dataland#emerging-technology-survey': { icon: CubeIcon, summary: 'See how the museum chose a ticketing platform.' },
  'write-with-open-access': { icon: PenNibIcon, summary: 'See how writing reveals objects in the Smithsonian’s collection.' },
};

export function ContentLink({ link, cardColors, hangStart, children }: {
  link: Exclude<LinkTarget, { kind: 'glossary' }>;
  cardColors?: ReadonlyMap<string, string>;
  hangStart?: string;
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
  if (!card) {
    return <a {...target} className={`link link-${link.kind}`} data-hang-start={hangStart}>{children}</a>;
  }

  const color = link.kind === 'internal' ? cardColors.get(link.pageId) : card.color;
  const Mark = card.icon;
  return (
    <a
      {...target}
      className="link-card"
      style={{ ['--destination' as string]: color }}
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-description`}
    >
      <span className="card-icon" aria-hidden="true"><Mark size={21} weight="fill" /></span>
      <span className="card-copy">
        <span className="card-title" id={`${id}-title`}>{children}</span>
        <span className="card-description" id={`${id}-description`}>{card.summary}</span>
      </span>
    </a>
  );
}
