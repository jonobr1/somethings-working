import { useLayoutEffect, useState, type RefObject } from 'react';
import type { Viewport } from '@/lib/camera';
import type { LayoutName } from '@/lib/graph';

type Fold = { start: number; end: number };
type CanvasViewport = Viewport & { measure: LayoutName; fold: Fold | null };

// A flat Duo reports one continuous viewport. Safari can keep reporting the
// cover screen after unfolding. Check the display as well as the window so
// a resized tablet window at the same width keeps its normal layout.
function isOpenDuo(width: number, height: number) {
  if (width !== 951 || height > 669 || window.devicePixelRatio !== 3) return false;
  const short = Math.min(screen.width, screen.height);
  const long = Math.max(screen.width, screen.height);
  return (short === 466 && long === 678) || (short === 669 && long === 951);
}

// The Viewport Segments and Device Posture APIs are still optional in Safari.
function horizontalFold(width: number, height: number, paired: boolean, touch: boolean): Fold | null {
  const { segments } = (window as Window & {
    viewport?: { segments?: readonly DOMRectReadOnly[] | null };
  }).viewport ?? {};
  if (segments && segments.length > 1) {
    const [left, right] = segments;
    if (segments.length !== 2 || left.right > right.left) return null; // Stacked screens.
    return { start: left.right, end: right.left };
  }

  if (paired || (touch && isOpenDuo(width, height))) {
    return { start: width / 2, end: width / 2 };
  }
  return null;
}

/** Commit the column measure and the camera's viewport together on a fold or rotation. */
export function useCanvasViewport(ref: RefObject<HTMLElement | null>) {
  const [size, setSize] = useState<CanvasViewport | null>(null);
  useLayoutEffect(() => {
    const view = ref.current;
    if (!view) return;
    const touch = window.matchMedia('(pointer: coarse)');
    const paired = window.matchMedia('(horizontal-viewport-segments: 2)');
    const posture = (navigator as Navigator & { devicePosture?: EventTarget }).devicePosture;

    // Keep Safari's scroll position at the start of the interactive viewport,
    // leaving room for the drawing behind its browser bars.
    const pinViewport = () => {
      const top = view.offsetTop;
      if (top > 0 && window.scrollY !== top) window.scrollTo(0, top);
    };
    const resize = () => {
      pinViewport();
      const { clientWidth: width, clientHeight: height } = view;
      const fold = horizontalFold(width, height, paired.matches, touch.matches);
      const columnSpace = fold?.start ?? width;
      const measure = columnSpace <= 760 || (touch.matches && columnSpace <= 940) ? 'phone' : 'desktop';
      setSize(prev => prev?.width === width && prev.height === height && prev.measure === measure &&
        prev.fold?.start === fold?.start && prev.fold?.end === fold?.end
        ? prev : { width, height, measure, fold });
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(view);
    window.addEventListener('resize', resize);
    paired.addEventListener('change', resize);
    touch.addEventListener('change', resize);
    posture?.addEventListener('change', resize);
    if (view.offsetTop > 0) window.addEventListener('scroll', pinViewport, { passive: true });
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', resize);
      paired.removeEventListener('change', resize);
      touch.removeEventListener('change', resize);
      posture?.removeEventListener('change', resize);
      window.removeEventListener('scroll', pinViewport);
    };
  }, [ref]);
  return size;
}
