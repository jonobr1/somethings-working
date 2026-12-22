import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ArrowUpRightIcon } from '@phosphor-icons/react/dist/ssr/ArrowUpRight';
import { InstagramLogoIcon } from '@phosphor-icons/react/dist/ssr/InstagramLogo';
import { PlayIcon } from '@phosphor-icons/react/dist/ssr/Play';
import { XIcon } from '@phosphor-icons/react/dist/ssr/X';
import type { Media } from '@/lib/graph';
import { useMediaVisibility } from './use-media-visibility';

/** Keep provider code off the canvas until a reader asks to watch. */
export function HostedMedia({ embed, label, focused, children }: {
  embed: NonNullable<Media['embed']>;
  label: string;
  focused: boolean;
  children: ReactNode;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const [view, setView] = useState<'poster' | 'inline' | 'dialog'>('poster');
  const close = useCallback(() => setView('poster'), []);
  useMediaVisibility(frame, view !== 'poster', focused, close);

  const post = embed.provider === 'instagram';
  const provider = post ? 'Instagram' : 'YouTube';
  const href = post ? `https://www.instagram.com/p/${embed.id}/?img_index=1`
    : `https://www.youtube.com/watch?v=${embed.id}`;
  const src = post ? `https://www.instagram.com/p/${embed.id}/embed/`
    : `https://www.youtube-nocookie.com/embed/${embed.id}?autoplay=1&playsinline=1&rel=0`;

  const open = () => {
    // A zoomed-in iframe could swallow every touch on the screen. Keep a
    // reachable close control at those scales and for the taller carousel.
    const box = frame.current!.getBoundingClientRect();
    const fits = box.width <= window.innerWidth && box.height + 60 <= window.innerHeight;
    setView(post || !fits ? 'dialog' : 'inline');
  };

  useEffect(() => {
    if (view === 'dialog') dialog.current!.showModal();
  }, [view]);

  const player = view !== 'poster' && (
    <iframe
      title={label}
      src={src}
      referrerPolicy="strict-origin-when-cross-origin"
      allow="autoplay; encrypted-media; picture-in-picture"
      allowFullScreen
    />
  );
  const source = (
    <a href={href} target="_blank" rel="noopener noreferrer" aria-label={`Open ${label} on ${provider}`}>
      {provider}<ArrowUpRightIcon size={16} aria-hidden="true" />
    </a>
  );
  const Icon = view === 'inline' ? XIcon : post ? InstagramLogoIcon : PlayIcon;
  const action = view === 'inline' ? 'Close player' : post ? `View ${label}` : 'Play film';
  return (
    <>
      <div className="media-plate">
        <div className="hosted-frame" ref={frame}>
          <a
            data-media-link
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            draggable={false}
            aria-label={`${post ? 'View' : 'Play'} ${label}`}
            onClick={event => {
              if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
              event.preventDefault();
              open();
            }}
          >
            {children}
          </a>
          {view === 'inline' && player}
        </div>
      </div>
      <div className="media-controls hosted-controls">
        <button type="button" onClick={view === 'inline' ? close : open}
          aria-label={view === 'inline' ? action : `${post ? 'View' : 'Play'} ${label}`}>
          <Icon size={20} weight={Icon === PlayIcon ? 'fill' : 'regular'} aria-hidden="true" />{action}
        </button>
        {source}
      </div>
      {view === 'dialog' && createPortal(
        <dialog
          className="media-dialog"
          data-provider={embed.provider}
          aria-label={label}
          ref={dialog}
          onClose={close}
          onClick={event => { if (event.target === event.currentTarget) event.currentTarget.close(); }}
        >
          <div className="media-controls hosted-controls">
            <button type="button" onClick={() => dialog.current?.close()}>
              <XIcon size={20} aria-hidden="true" />Close
            </button>
            {source}
          </div>
          {player}
        </dialog>,
        document.body,
      )}
    </>
  );
}
