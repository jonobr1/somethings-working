import { createTimeline, type Timeline } from 'animejs';
import { centreOn, type CameraState, type Target, type Viewport } from '@/lib/camera';
import type { wordmarkBox } from './wordmark';

export const editing = process.env.NODE_ENV === 'development' && process.env.NEXT_PUBLIC_INTRO_EDITOR === '1';

type Shot = { pan: number; reveal: number; home: number };

/** Keep literal IDs, positions and values here so the Anime.js editor can
 * find each track and write timing changes back to this file. */
function createIntro(view: HTMLElement, shot: Shot) {
  const name = view.querySelector<HTMLElement>('.wordmark-frame')!;
  const first = name.querySelector<HTMLElement>('.o1')!;
  const second = name.querySelector<HTMLElement>('.o2')!;
  const intro = createTimeline({ id: 'Studio intro', autoplay: false });
  intro.set([first, second], { id: 'Upright letters', fontStyle: 'normal' }, 0);
  // Five beats at 440 ms, travelling at a constant speed from S to g.
  intro.add(shot, { id: 'Pan right', pan: [0, 1], duration: 2200, ease: 'linear' }, 120);
  intro.set(first, { id: 'First italic o', fontStyle: 'italic' }, 280);
  intro.set(second, { id: 'Second italic o', fontStyle: 'italic' }, 1620);
  intro.add(shot, { id: 'Full name', reveal: [0, 1], duration: 350, ease: 'outSine' }, 2320);
  intro.add(shot, { id: 'Frame Home', home: [0, 1], duration: 350, ease: 'inOutSine' }, 3080);
  return intro.init();
}

// Use one eased value for the whole screen transform. Every point travels
// in a straight line, keeping the zoom origin fixed throughout the move.
function interpolateView(from: CameraState, to: CameraState, t: number): CameraState {
  return {
    x: from.x + (to.x - from.x) * t,
    y: from.y + (to.y - from.y) * t,
    scale: from.scale + (to.scale - from.scale) * t,
  };
}

/** Sample the same views during playback, resizing and editor scrubbing. */
export function introCamera(
  shot: Shot, box: ReturnType<typeof wordmarkBox>, target: Target, view: Viewport,
) {
  const close = view.height / box.height;
  const fit = Math.min(close, view.width * 0.88 / box.width);
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  // Measure the pan once at close-up scale. Both edges of the wordmark
  // then travel toward their final insets for the entire reveal.
  const offset = (shot.pan - 0.5) * Math.max(0, box.width - view.width / close);
  const closeUp = centreOn({ x: x + offset, y, scale: close }, view);
  const fullName = centreOn({ x, y, scale: fit }, view);
  const logo = interpolateView(closeUp, fullName, shot.reveal);
  return interpolateView(logo, centreOn(target, view), shot.home);
}

export function playIntro(view: HTMLElement, target: Target) {
  let timeline: Timeline | undefined;
  let disposed = false;
  const shot = { pan: 0, reveal: 0, home: 0 };
  view.setAttribute('data-intro', '');
  const run = {
    shot, target, ready: false,
    get done() { return !timeline || (!editing && timeline.completed); },
    dispose() {
      disposed = true;
      timeline?.revert();
      view.removeAttribute('data-intro');
    },
  };

  async function start() {
    await Promise.all([
      document.fonts.load('400 64px "Instrument Serif"', 'Something’s Working'),
      document.fonts.load('italic 400 64px "Instrument Serif"', 'o'),
    ]);
    if (disposed) return;
    timeline = createIntro(view, shot);
    run.ready = true;
    if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) timeline.play();
    // Keep the development guard at the import site so webpack never
    // emits the editor, even as an unused async chunk, in a release.
    if (process.env.NODE_ENV === 'development' && editing) {
      const { editor } = await import('@animatorkit/editor');
      editor.select('Studio intro');
    }
  }
  start().catch((error) => {
    // A missing font or dev module must never strand a visitor on a blank page.
    console.error('Unable to start the intro', error);
    shot.home = 1;
    run.ready = true;
  });
  return run;
}
