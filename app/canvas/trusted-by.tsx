import { useEffect, useRef } from 'react';

// Optical widths in the two-baseline row. Each mark keeps its aspect ratio.
const logos: Record<string, [file: string, width: number]> = {
  'Tate Modern': ['tate.svg', 111],
  Dataland: ['dataland.svg', 120],
  Smithsonian: ['smithsonian.svg', 102],
  Google: ['google.svg', 80],
  'Google Arts & Culture': ['google.svg', 80],
  Meta: ['meta.svg', 72],
  Stripe: ['stripe.svg', 67],
  Clockshop: ['clockshop.png', 80],
  'Cooper Hewitt': ['cooper-hewitt.svg', 73],
  'Sounds Studio': ['sounds-studio.png', 102],
  WITHIN: ['within.svg', 106],
  'Miami City Ballet': ['miami-city-ballet.svg', 114],
};

function Marks({ clients, copy = false }: { clients: string[]; copy?: boolean }) {
  return (
    <ul aria-hidden={copy || undefined}>
      {clients.map(name => {
        const logo = logos[name];
        return (
          <li key={name}>
            {logo ? (
              <img src={'/clients/' + logo[0]} width={logo[1]} alt={copy ? '' : name} draggable={false} />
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
