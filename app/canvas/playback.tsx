'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Word-level karaoke over whatever prose is in the container.
 *
 * The highlight is positioned from a DOM Range, so it follows real line breaks
 * at any measure and needs no layout data. Browser speech synthesis stands in
 * for the cloned-voice track: `onboundary` gives character offsets, which is
 * the same signal shape a timings file provides. Swapping in real audio means
 * replacing `speak()` and feeding offsets from `{ start, end, charIndex }`.
 */

type WordBox = { left: number; top: number; width: number; height: number };

function collectTextNodes(root: HTMLElement): Text[] {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (!node.nodeValue?.trim()) return NodeFilter.FILTER_REJECT;
      const parent = (node as Text).parentElement;
      if (!parent) return NodeFilter.FILTER_REJECT;
      if (parent.closest('[data-no-speech]')) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  const out: Text[] = [];
  let n: Node | null;
  while ((n = walker.nextNode())) out.push(n as Text);
  return out;
}

export function Playback({
  container,
  title,
  scaleRef,
}: {
  container: React.RefObject<HTMLElement | null>;
  title: string;
  scaleRef: React.MutableRefObject<number>;
}) {
  const [state, setState] = useState<'idle' | 'speaking'>('idle');
  const [box, setBox] = useState<WordBox | null>(null);
  const indexRef = useRef<{ text: string; nodes: Text[]; starts: number[] } | null>(null);
  const [supported, setSupported] = useState(false);

  // Detected after mount so the first client render matches the server.
  useEffect(() => {
    setSupported('speechSynthesis' in window);
  }, []);

  const buildIndex = useCallback(() => {
    const root = container.current;
    if (!root) return null;
    const nodes = collectTextNodes(root);
    const starts: number[] = [];
    let text = '';
    for (const node of nodes) {
      starts.push(text.length);
      text += node.nodeValue + ' ';
    }
    const index = { text, nodes, starts };
    indexRef.current = index;
    return index;
  }, [container]);

  /** Place the highlight over the word containing a global character offset. */
  const place = useCallback(
    (charIndex: number, length: number) => {
      const root = container.current;
      const index = indexRef.current;
      if (!root || !index) return;

      let i = index.starts.length - 1;
      while (i > 0 && index.starts[i] > charIndex) i--;
      const node = index.nodes[i];
      const local = charIndex - index.starts[i];
      if (!node || local < 0 || local >= (node.nodeValue?.length ?? 0)) return;

      const range = document.createRange();
      range.setStart(node, local);
      range.setEnd(node, Math.min((node.nodeValue?.length ?? 0), local + Math.max(1, length)));
      const rect = range.getBoundingClientRect();
      const host = root.getBoundingClientRect();
      const scale = scaleRef.current || 1;
      range.detach?.();
      if (!rect.width) return;

      setBox({
        left: (rect.left - host.left) / scale,
        top: (rect.top - host.top) / scale,
        width: rect.width / scale,
        height: rect.height / scale,
      });
    },
    [container, scaleRef],
  );

  const stop = useCallback(() => {
    if (supported) window.speechSynthesis.cancel();
    setState('idle');
    setBox(null);
  }, [supported]);

  const speak = useCallback(() => {
    if (!supported) return;
    const index = buildIndex();
    if (!index) return;

    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(index.text);
    utterance.rate = 0.98;
    utterance.onboundary = (event) => {
      if (event.name && event.name !== 'word') return;
      place(event.charIndex, event.charLength || 1);
    };
    utterance.onend = () => {
      setState('idle');
      setBox(null);
    };
    utterance.onerror = () => {
      setState('idle');
      setBox(null);
    };
    setState('speaking');
    window.speechSynthesis.speak(utterance);
  }, [supported, buildIndex, place]);

  useEffect(() => () => { if (supported) window.speechSynthesis.cancel(); }, [supported]);

  return (
    <>
      <button
        type="button"
        className="play"
        data-no-speech
        onClick={state === 'speaking' ? stop : speak}
        disabled={!supported}
        aria-label={state === 'speaking' ? `Stop reading ${title}` : `Read ${title} aloud`}
        title={supported ? undefined : 'Speech synthesis unavailable in this browser'}
      >
        <span className="play-glyph" aria-hidden="true">
          {state === 'speaking' ? '■' : '▶'}
        </span>
        <span className="play-label">
          {state === 'speaking' ? 'Stop' : 'Read aloud'}
        </span>
      </button>
      {box && (
        <span
          className="karaoke"
          aria-hidden="true"
          style={{
            transform: `translate3d(${box.left}px, ${box.top}px, 0)`,
            width: box.width,
            height: box.height,
          }}
        />
      )}
    </>
  );
}
