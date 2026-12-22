import { useEffect, useRef, useState, type ReactNode } from 'react';

const ADVANCE_MS = 4000;
const RESUME_MS = 1000;

type Card = { label: string; color?: string; content: ReactNode };

export function CardCarousel({ cards, capacity, focused }: {
  cards: Card[];
  capacity: number;
  focused: boolean;
}) {
  const root = useRef<HTMLElement>(null);
  const [slide, setSlide] = useState({ index: 0, direction: 0 });
  const [visible, setVisible] = useState(false);
  const [motion, setMotion] = useState<boolean | null>(null);
  const [hovered, setHovered] = useState(false);
  const [keyboard, setKeyboard] = useState(false);
  const [interacting, setInteracting] = useState(false);
  const resume = useRef(0);
  const count = cards.length;

  useEffect(() => {
    const preference = matchMedia('(prefers-reduced-motion: no-preference)');
    const sync = () => setMotion(preference.matches);
    sync();
    preference.addEventListener('change', sync);
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting));
    observer.observe(root.current!);
    return () => {
      observer.disconnect();
      preference.removeEventListener('change', sync);
      window.clearTimeout(resume.current);
    };
  }, []);

  function deferRotation() {
    setInteracting(true);
    window.clearTimeout(resume.current);
    resume.current = window.setTimeout(() => setInteracting(false), RESUME_MS);
  }

  useEffect(() => {
    if (!focused || !visible || !motion || hovered || keyboard || interacting) return;
    const timer = window.setInterval(() => {
      if (document.hidden || root.current?.closest('[data-intro], .is-zoomed-out')) return;
      setSlide(({ index }) => ({ index: (index + 1) % count, direction: 1 }));
    }, ADVANCE_MS);
    return () => window.clearInterval(timer);
  }, [count, focused, visible, motion, hovered, keyboard, interacting]);

  // On phones the next card peeks out on the right. A two-card loop needs
  // an inert copy for just the time the same card is exiting on the left.
  const phone = capacity === 1;
  const next = (slide.index + 1) % count;
  const direction = motion ? slide.direction : 0;
  const leading = direction === 1 ? 1 : 0;
  const first = (slide.index - leading + count) % count;
  const slots = phone && count === 2 && leading ? 3 : count;
  return (
    <nav
      className="cta link-cards card-carousel"
      ref={root}
      aria-label="Related"
      aria-roledescription="carousel"
      onPointerEnter={event => { if (event.pointerType !== 'touch') setHovered(true); }}
      onPointerLeave={event => {
        if (event.pointerType === 'touch') return;
        setHovered(false);
        deferRotation();
      }}
      onClickCapture={deferRotation}
      onFocus={event => setKeyboard(event.target.matches(':focus-visible'))}
      onBlur={event => {
        if (!event.currentTarget.contains(event.relatedTarget)) setKeyboard(false);
      }}
    >
      <div className="card-window" data-direction={direction}>
        {Array.from({ length: slots }, (_, slot) => {
          const index = (first + slot) % count;
          const outside = motion !== null && (slot < leading || slot >= leading + capacity);
          return (
            <div
              className="card-slot"
              key={`${slide.index}-${leading && slot === 0 ? 'exit' : index}`}
              inert={outside}
              aria-hidden={outside || undefined}
              onAnimationEnd={slot === 0 && direction !== 0
                ? () => setSlide({ index: slide.index, direction: 0 })
                : undefined}
            >
              {cards[index].content}
            </div>
          );
        })}
        {phone && (
          <button
            className="card-peek"
            type="button"
            aria-label={`Show next card, ${cards[next].label}`}
            onClick={() => setSlide({ index: next, direction: 1 })}
          />
        )}
      </div>
      <div className="card-controls">
        {cards.map(({ label, color }, index) => (
          <button
            key={index}
            type="button"
            className="card-dot"
            aria-label={`Show ${label}, ${index + 1} of ${count}`}
            aria-current={index === slide.index ? 'true' : undefined}
            style={{ color }}
            onClick={() => {
              if (index === slide.index) return;
              const forward = index === (slide.index + 1) % count;
              setSlide({ index, direction: forward ? 1 : -1 });
            }}
          />
        ))}
      </div>
    </nav>
  );
}
