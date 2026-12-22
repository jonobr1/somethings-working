import { createContext, useContext, useEffect, type RefObject } from 'react';

export type Player = { element: HTMLElement; stop: () => void };
export const ActivePlayer = createContext<RefObject<Player | null> | null>(null);

/** Only the active player needs an observer. Its frame also guides rotation. */
export function useMediaVisibility(ref: RefObject<HTMLElement | null>, playing: boolean, focused: boolean, stop: () => void) {
  const active = useContext(ActivePlayer);
  useEffect(() => {
    if (!playing) return;
    const target = ref.current!;
    if (active) {
      active.current?.stop();
      active.current = { element: target, stop };
    }
    // Rotation can put a film outside the previous viewport for a frame.
    let timer: number;
    const observer = new IntersectionObserver(([entry]) => {
      window.clearTimeout(timer);
      if (!entry.isIntersecting) timer = window.setTimeout(stop, 150);
    });
    observer.observe(target);
    const onHide = () => { if (document.hidden) stop(); };
    document.addEventListener('visibilitychange', onHide);
    return () => {
      if (active?.current?.element === target) active.current = null;
      window.clearTimeout(timer);
      observer.disconnect();
      document.removeEventListener('visibilitychange', onHide);
    };
  }, [active, playing, ref, stop]);

  useEffect(() => {
    if (!focused) stop();
  }, [focused, stop]);
}
