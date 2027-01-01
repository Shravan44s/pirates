'use client';

import Image from 'next/image';
import { useEffect, useRef, useState } from 'react';
import { Painted, type SceneKind } from './Painted';

/**
 * A full-bleed cinematic frame: a painted fallback, then the game's own render over it (the first of `img` that loads),
 * then an optional short video loop that only downloads once the frame is on screen and the visitor has not asked for
 * less motion or less data. A slow push-in keeps stills alive. Missing files just leave the layer below showing.
 */
export function CineMedia({ img, video, kind, alt = '', preload = false, push = true, position = '50% 50%', videoOnPhone = false, className }: {
  img: string | string[];
  video?: string;
  kind: SceneKind;
  alt?: string;
  /** The hero still: preloaded, shown at once (it is the largest paint). */
  preload?: boolean;
  push?: boolean;
  position?: string;
  /** Section loops are desktop-only by default; the hero loop plays everywhere. */
  videoOnPhone?: boolean;
  className?: string;
}) {
  const list = Array.isArray(img) ? img : [img];
  const [which, setWhich] = useState(0);
  const [shown, setShown] = useState(preload);
  const [failed, setFailed] = useState(false);
  const [src, setSrc] = useState<string | undefined>();
  const [playing, setPlaying] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const vid = useRef<HTMLVideoElement>(null);

  // Load the loop when the frame comes into view, pause it when it leaves (keeps scrolling at 60 fps).
  useEffect(() => {
    if (!video || !box.current) return;
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const saver = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData;
    const small = !matchMedia('(min-width: 768px)').matches;
    if (calm || saver || (small && !videoOnPhone)) return;
    const io = new IntersectionObserver(([e]) => {
      const v = vid.current;
      if (e.isIntersecting) {
        setSrc(video);
        void v?.play().catch(() => {});
      } else v?.pause();
    }, { rootMargin: '200px 0px' });
    io.observe(box.current);
    return () => io.disconnect();
  }, [video, videoOnPhone]);

  return (
    <div ref={box} className={`absolute inset-0 overflow-hidden bg-ink ${className ?? ''}`}>
      <div className="absolute inset-0 will-change-transform" style={push ? { animation: 'push-in 26s ease-out infinite alternate' } : undefined}>
        <Painted kind={kind} />
        {!failed && (
          <Image
            key={list[which]}
            src={list[which]}
            alt={alt}
            fill
            sizes="100vw"
            quality={72}
            preload={preload}
            loading={preload ? 'eager' : 'lazy'}
            onLoad={() => setShown(true)}
            onError={() => {
              if (which + 1 < list.length) setWhich(which + 1);
              else setFailed(true);
            }}
            className="object-cover transition-opacity duration-1000"
            style={{ objectPosition: position, opacity: shown ? 1 : 0 }}
          />
        )}
        {video && (
          <video
            ref={vid}
            src={src}
            muted
            loop
            playsInline
            autoPlay
            preload="none"
            aria-hidden="true"
            onPlaying={() => setPlaying(true)}
            onError={() => setPlaying(false)}
            className="absolute inset-0 h-full w-full object-cover transition-opacity duration-[1400ms]"
            style={{ objectPosition: position, opacity: playing ? 1 : 0 }}
          />
        )}
      </div>
    </div>
  );
}

/** Film grain and a soft vignette: laid over every cinematic frame. */
export function Grade({ vignette = true }: { vignette?: boolean }) {
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden">
      {vignette && <div className="absolute inset-0" style={{ background: 'radial-gradient(130% 100% at 50% 45%, transparent 50%, rgba(3,4,6,.7) 100%)' }} />}
      <div className="film-grain" />
    </div>
  );
}
