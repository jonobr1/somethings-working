import { useEffect, useRef } from 'react';
import { ExternalIcon } from './external-icon';

// Optical widths in the two-baseline row. Each mark keeps its aspect ratio.
const logos: Record<string, [file: string, width: number, url: string]> = {
  'Tate Modern': ['tate.svg', 111, 'https://www.tate.org.uk/visit/tate-modern'],
  Dataland: ['dataland.svg', 120, 'https://www.dataland.art/'],
  Smithsonian: ['smithsonian.svg', 102, 'https://www.si.edu/'],
  Google: ['google.svg', 80, 'https://www.google.com/'],
  'Google Arts & Culture': ['google.svg', 80, 'https://artsandculture.google.com/'],
  Meta: ['meta.svg', 72, 'https://www.meta.com/about/'],
  Stripe: ['stripe.svg', 67, 'https://stripe.com/'],
  Clockshop: ['clockshop.png', 80, 'https://clockshop.org/'],
  'Cooper Hewitt': ['cooper-hewitt.svg', 73, 'https://www.cooperhewitt.org/'],
  'Sounds Studio': ['sounds-studio.png', 102, 'https://jonofyi.substack.com/p/client-project-sounds-studio'],
  WITHIN: ['within.svg', 106, 'https://with.in/'],
  'Miami City Ballet': ['miami-city-ballet.svg', 114, 'https://www.miamicityballet.org/'],
  'The Rivalry': ['the-rivalry.png', 110, 'https://therivalry.co/'],
  Cartwheel: ['cartwheel.svg', 124, 'https://getcartwheel.com/'],
};

function Marks({ clients, copy = false }: { clients: string[]; copy?: boolean }) {
  return (
    <ul aria-hidden={copy || undefined}>
      {clients.map(name => {
        const logo = logos[name];
        return (
          <li key={name}>
            {logo ? (
              <a href={logo[2]} target="_blank" rel="noopener noreferrer" tabIndex={copy ? -1 : undefined}>
                <img src={'/clients/' + logo[0]} width={logo[1]} alt={copy ? '' : name} decoding="async" draggable={false} />
                <ExternalIcon />
              </a>
            ) : name}
          </li>
        );
      })}
    </ul>
  );
}

export function TrustedBy({ names, focused }: { names: string; focused: boolean }) {
  const clients = names.split('·').map(name => name.trim()).filter(Boolean);
  const strip = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!focused) return;
    const el = strip.current!;
    const observer = new IntersectionObserver(([entry]) => {
      el.toggleAttribute('data-visible', entry.isIntersecting);
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
      el.removeAttribute('data-visible');
    };
  }, [focused]);

  return (
    <div className="trusted-by" ref={strip}>
      <div className="client-row">
        <div className="client-skeleton" aria-hidden="true">
          {clients.slice(0, 5).map(name => (
            <span key={name} style={{ flexGrow: logos[name]?.[1] ?? 90 }} />
          ))}
        </div>
        <div className="client-track">
          <Marks clients={clients} />
          <Marks clients={clients} copy />
        </div>
      </div>
    </div>
  );
}
