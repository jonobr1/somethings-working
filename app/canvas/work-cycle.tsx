import { Fragment, useEffect, useId, useMemo, useRef, useState } from 'react';
import { eases } from 'animejs';
import Two from 'two.js';
import type { WorkStep } from '@/lib/graph';
import { assignColors } from '@/lib/palette';

const HOLD_MS = 850;
const DRAW_MS = 650;
const WORD_MS = 250;
// Separate from the map colors, with at least 7:1 contrast on the paper.
const STEP_COLORS = ['#a4003b', '#0042c2', '#005c3c'];

function StepCopy({ paragraphs }: Pick<WorkStep, 'paragraphs'>) {
  const lines = paragraphs.map(text => text.split(/\s+/));
  // Finish the last word before the next arrow starts, even for two paragraphs.
  const count = lines.reduce((n, words) => n + words.length, 0);
  const stagger = Math.min(40, (HOLD_MS - WORD_MS) / Math.max(1, count - 1));
  let index = 0;
  return lines.map((words, i) => (
    <p key={i}>
      {words.map((word, j) => (
        <Fragment key={j}>
          {j > 0 && ' '}
          <span style={{ animationDelay: `${Math.round(index++ * stagger)}ms`, animationDuration: `${WORD_MS}ms` }}>
            {word}
          </span>
        </Fragment>
      ))}
    </p>
  ));
}

// Figma exports each curved stroke followed by its own arrowhead. Keep
// their original offset and turn the head with the tangent at the cut.
type Path = InstanceType<typeof Two.Path>;

function arrow(path: Path, head: Path) {
  const point = new Two.Anchor();
  const tangent = (t: number) => {
    path.getPointAt(t, point);
    const { left, right } = point.controls;
    return Math.atan2(right.y - left.y, right.x - left.x);
  };
  const endAngle = tangent(1);
  const offset = head.position.clone().sub(path.position).sub(point);
  return (t: number) => {
    path.visible = head.visible = t > 0;
    path.ending = t;
    head.rotation = tangent(t) - endAngle;
    head.position.copy(offset).rotate(head.rotation).add(point).add(path.position);
  };
}

export function WorkCycle({ phone, steps }: { phone: boolean; steps: WorkStep[] }) {
  const groupId = useId();
  const colors = useMemo(() => assignColors(steps.map(step => step.title), STEP_COLORS), [steps]);
  const [active, setActive] = useState(0);
  const stage = useRef<HTMLDivElement>(null);
  const takeOver = useRef<() => void>(null);
  const artwork = phone ? '/how-we-work-phone.svg' : '/how-we-work.svg';

  useEffect(() => {
    const host = stage.current!;
    const two = new Two({ type: Two.Types.svg, width: phone ? 440 : 720, height: phone ? 360 : 480 });
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    let disposed = false;
    let frame = 0;
    let hold = 0;
    let visible = false;
    let manual = false;
    let arrows: ReturnType<typeof arrow>[] = [];

    function draw(progress: number) {
      arrows.forEach((set, i) => set(Math.min(1, Math.max(0, progress - i))));
      two.update();
    }

    // Follow each arrow to its destination. The last one returns to Define.
    function visit(index: number) {
      setActive(index % steps.length);
      if (index === steps.length) return;
      hold = window.setTimeout(() => {
        const start = performance.now();
        function tick(now: number) {
          const progress = Math.min(1, Math.max(0, now - start) / DRAW_MS);
          draw(index + eases.inOutSine(progress));
          if (progress < 1) frame = requestAnimationFrame(tick);
          else visit(index + 1);
        }
        frame = requestAnimationFrame(tick);
      }, HOLD_MS);
    }

    function sync() {
      window.clearTimeout(hold);
      cancelAnimationFrame(frame);
      if (!arrows.length) return;
      const play = visible && !manual && !reduced.matches;
      draw(play ? 0 : arrows.length);
      if (play) visit(0);
    }

    // Camera focus can change while the ring is still on screen. Only an
    // actual exit rearms the tour after a reader has picked a step.
    takeOver.current = () => {
      if (manual) return;
      manual = true;
      sync();
    };
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (visible === entry.isIntersecting) continue;
        visible = entry.isIntersecting;
        host.toggleAttribute('data-visible', visible);
        if (!visible) manual = false;
        sync();
      }
    });
    observer.observe(host);
    reduced.addEventListener('change', sync);

    two.load(artwork, group => {
      if (disposed) return;
      const ring = group.getById('Ring');
      if (!(ring instanceof Two.Group)) return;
      const paths = Array.from(ring.children).filter((p): p is Path => p instanceof Two.Path);
      if (paths.length !== steps.length * 2) return;
      arrows = steps.map((_, i) => arrow(paths[2 * i], paths[2 * i + 1]));
      two.add(group);
      two.appendTo(host);
      sync();
    });
    return () => {
      disposed = true;
      takeOver.current = null;
      host.removeAttribute('data-visible');
      window.clearTimeout(hold);
      cancelAnimationFrame(frame);
      observer.disconnect();
      reduced.removeEventListener('change', sync);
      two.dispose();
    };
  }, [artwork, phone, steps.length]);

  return (
    <div className="work-cycle">
      <div className="work-ring" ref={stage} aria-hidden="true" />
      <ol role="list" aria-label="How we work" onFocus={() => takeOver.current?.()}>
        {steps.map(({ title, caption, paragraphs }, i) => (
          <li key={title} style={{ ['--step' as string]: colors.get(title) }}>
            <label>
              <input
                type="radio"
                name={groupId}
                checked={active === i}
                aria-describedby={`${groupId}-${i}`}
                onClick={() => takeOver.current?.()}
                onChange={() => setActive(i)}
              />
              <span>{title}</span>
              <small>{caption}</small>
            </label>
            <div className="work-copy" id={`${groupId}-${i}`}>
              <StepCopy paragraphs={paragraphs} />
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}
