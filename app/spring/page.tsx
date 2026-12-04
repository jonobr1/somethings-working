'use client';

import { useRef, useState } from 'react';
import SpringStage, { type SpringFinish, type SpringHandle, type SpringPose } from '../_spring/spring-stage';
import type { SpringActionName } from '../_spring/spring-sim';
import styles from './spring.module.css';

const ACTIONS: Array<{ name: SpringActionName; label: string; options?: Record<string, number> }> = [
  { name: 'push', label: 'Push' },
  { name: 'pop', label: 'Pop' },
  { name: 'bounce', label: 'Bounce' },
  { name: 'slinky', label: 'Slinky' },
  { name: 'walk', label: 'Walk →', options: { steps: 1, direction: 1 } },
  { name: 'walk', label: '← Walk', options: { steps: 1, direction: -1 } },
];

const FINISHES: Array<{ name: SpringFinish; color: string }> = [
  { name: 'midnight', color: '#020202' },
  { name: 'carrot', color: '#FA7E1C' },
  { name: 'forest', color: '#556F19' },
  { name: 'sky', color: '#83B6E2' },
  { name: 'chrome', color: 'linear-gradient(135deg,#fafafa,#9a9a9a 55%,#eee)' },
  { name: 'cream', color: '#FFF8EF' },
];

export default function SpringPage() {
  const spring = useRef<SpringHandle>(null);
  const [finish, setFinish] = useState<SpringFinish>('midnight');
  const [autoplay, setAutoplay] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [pose, setPose] = useState<SpringPose>('float');
  const [compare, setCompare] = useState(false);
  const mark = pose === 'logomark';

  async function download() {
    if (!spring.current) return;
    setExporting(true);
    try {
      const blob = await spring.current.exportGLB();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'somethings-working-spring.glb';
      a.click();
      URL.revokeObjectURL(url);
    } finally {
      setExporting(false);
    }
  }

  return (
    <main className={styles.page}>
      <SpringStage
        ref={spring}
        className={styles.stage}
        finish={finish} autoplay={autoplay && !mark}
        pose={pose}
        orbit
        gui
      />
      {mark && compare && (
        // The SVG mark in carrot, contained in the same box the stage frames the coil in.
        <div className={styles.compare} aria-hidden="true" />
      )}

      <header className={styles.header}>
        <h1>Spring</h1>
        <p>
          {mark
            ? 'Logomark pose: the coil frozen and framed to match the SVG mark.'
            : 'Rigged logomark. 24 joints, simulated. Drag to look around; click to pop it.'}
        </p>
      </header>

      <div className={styles.controls}>
        <div className={styles.group} role="group" aria-label="Actions">
          {ACTIONS.map((action) => (
            <button
              key={action.label}
              type="button"
              disabled={mark}
              onClick={() => spring.current?.play(action.name, action.options)}
            >
              {action.label}
            </button>
          ))}
          <button type="button" aria-pressed={autoplay} disabled={mark} onClick={() => setAutoplay((a) => !a)}>
            {autoplay ? 'Stop loop' : 'Loop'}
          </button>
        </div>
        <div className={styles.group} role="group" aria-label="Pose">
          <button type="button" aria-pressed={mark} onClick={() => setPose(mark ? 'float' : 'logomark')}>
            Logomark
          </button>
          {mark && (
            <button type="button" aria-pressed={compare} onClick={() => setCompare((c) => !c)}>
              Compare with SVG
            </button>
          )}
        </div>
        <div className={styles.group} role="radiogroup" aria-label="Finish">
          {FINISHES.map((f) => (
            <button
              key={f.name}
              type="button"
              role="radio"
              aria-checked={finish === f.name}
              aria-label={f.name}
              title={f.name}
              className={styles.swatch}
              style={{ background: f.color }}
              onClick={() => setFinish(f.name)}
            />
          ))}
        </div>
        <button type="button" className={styles.export} onClick={download} disabled={exporting}>
          {exporting ? 'Baking…' : 'Download .glb'}
        </button>
      </div>
    </main>
  );
}
