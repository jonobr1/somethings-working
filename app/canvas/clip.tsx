import { useCallback, useEffect, useRef, useState } from 'react';
import { PauseIcon } from '@phosphor-icons/react/dist/ssr/Pause';
import { PlayIcon } from '@phosphor-icons/react/dist/ssr/Play';
import { SpeakerSimpleSlashIcon } from '@phosphor-icons/react/dist/ssr/SpeakerSimpleSlash';
import type { Media } from '@/lib/graph';
import { useMediaVisibility } from './use-media-visibility';

function clock(seconds: number) {
  const t = Math.round(seconds);
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
}

/** Keep the entire movie available to the camera. Only the scrubber owns a
 * drag, and the native player remains available in the no-script document. */
export function Clip({ frame, focused }: { frame: Media; focused: boolean }) {
  const player = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  const [duration, setDuration] = useState(0);
  const [time, setTime] = useState(0);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    player.current!.controls = false;
  }, []);

  const pause = useCallback(() => player.current?.pause(), []);
  useMediaVisibility(player, playing, focused, pause);

  const toggle = () => {
    const video = player.current!;
    if (!video.paused) return video.pause();
    // A second request or leaving the frame can cancel a pending play().
    video.play().catch(error => {
      if (error.name !== 'AbortError') setFailed(true);
    });
  };
  const action = playing ? 'Pause' : duration && time >= duration ? 'Replay' : 'Play';
  const Icon = playing ? PauseIcon : PlayIcon;

  return (
    <>
      <div className="media-plate">
        <video
          ref={player}
          className="media-art"
          src={frame.src}
          poster={frame.poster}
          width={frame.width}
          height={frame.height}
          aria-label={frame.alt}
          controls muted playsInline preload="none"
          onLoadedMetadata={e => setDuration(e.currentTarget.duration)}
          onTimeUpdate={e => setTime(e.currentTarget.currentTime)}
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onError={() => setFailed(true)}
        />
      </div>
      <div className="media-controls clip-controls">
        {failed ? (
          <a className="link" href={frame.src} target="_blank" rel="noopener noreferrer">Open {frame.label} (MP4)</a>
        ) : (
          <>
            <button type="button" onClick={toggle} aria-label={`${action} ${frame.label}`}>
              <Icon size={20} weight="fill" aria-hidden="true" />{action}
            </button>
            <input
              type="range" min={0} max={duration || 1} step={0.1} value={time}
              style={{ ['--played' as string]: `${duration ? time * 100 / duration : 0}%` }}
              disabled={!duration}
              aria-label={`Seek ${frame.label}`}
              aria-valuetext={`${clock(time)} of ${clock(duration)}`}
              onPointerDownCapture={e => e.stopPropagation()}
              onChange={e => {
                setTime(e.currentTarget.valueAsNumber);
                player.current!.currentTime = e.currentTarget.valueAsNumber;
              }}
            />
            {duration > 0 && <span aria-hidden="true">{clock(time)} / {clock(duration)}</span>}
            <SpeakerSimpleSlashIcon size={20} weight="fill" role="img" aria-label="No audio" />
          </>
        )}
      </div>
    </>
  );
}
