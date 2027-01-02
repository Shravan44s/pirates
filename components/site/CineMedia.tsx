'use client';

import Image from 'next/image';
import { useEffect, useRef, useState } from 'react';
import { MEDIA_4K } from './media4k';
import { Painted, type SceneKind } from './Painted';

/**
 * Screens that show more than about 2400 device pixels across (a Retina laptop, a 1440p or 4K monitor) get the 4K
 * renders; everyone else keeps the 1080p files. Both spellings of the density query, for Safari before 16.
 */
const BIG_SCREEN = [
  '(min-width: 1200px) and (min-resolution: 2dppx)', '(min-width: 1200px) and (-webkit-min-device-pixel-ratio: 2)',
  '(min-width: 1600px) and (min-resolution: 1.5dppx)', '(min-width: 1600px) and (-webkit-min-device-pixel-ratio: 1.5)',
  '(min-width: 2400px)',
].join(', ');

/** The 4K render of a /media file with the given extension, once tools/render-media.mjs --res 4k has made it. */
function uhd(file: string, ext: string) {
  const name = /^\/media\/([\w-]+)\.\w+$/.exec(file)?.[1];
  return name && MEDIA_4K.includes(`${name}.${ext}`) ? `/media/4k/${name}.${ext}` : null;
}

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
  /** The 4K still failed to load: fall back to the 1080p one. */
  const [no4k, setNo4k] = useState(false);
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

  const still4k = no4k ? null : uhd(list[which], 'webp');
  // With a 4K source the browser picks the file, so a preload hint could fetch the wrong one: ask for priority instead.
  const image = !failed && (
    <Image
      key={list[which]}
      src={list[which]}
      alt={alt}
      fill
      sizes="100vw"
      preload={preload && !still4k}
      fetchPriority={preload && still4k ? 'high' : undefined}
      loading={preload ? 'eager' : 'lazy'}
      onLoad={() => setShown(true)}
      onError={(e) => {
        if (e.currentTarget.currentSrc.includes('/media/4k/')) setNo4k(true);
        else if (which + 1 < list.length) setWhich(which + 1);
        else setFailed(true);
      }}
      className="object-cover transition-opacity duration-1000"
      style={{ objectPosition: position, opacity: shown ? 1 : 0 }}
    />
  );
  // Sources in order of preference; each browser plays the first it can: the 4K VP9, the 4K HEVC (Safari), then the
  // 1080p file. Media queries on <source> need Chrome and Firefox 120; older ones take the first type they can play.
  const sources = video ? [
    { src: uhd(video, 'webm'), type: 'video/webm; codecs="vp9"', big: true },
    { src: uhd(video, 'mp4'), type: 'video/mp4; codecs="hvc1.1.6.L150.90"', big: true },
    { src: video, type: video.endsWith('.mp4') ? 'video/mp4' : 'video/webm', big: false },
  ].filter((v) => v.src) : [];

  return (
    <div ref={box} className={`absolute inset-0 overflow-hidden bg-ink ${className ?? ''}`}>
      <div className="absolute inset-0 will-change-transform" style={push ? { animation: 'push-in 26s ease-out infinite alternate' } : undefined}>
        <Painted kind={kind} />
        {still4k ? (
          <picture className="absolute inset-0">
            <source media={BIG_SCREEN} srcSet={still4k} type="image/webp" />
            {image}
          </picture>
        ) : image}
        {video && (
          <video
            ref={vid}
            muted
            loop
            playsInline
            autoPlay
            preload="none"
            aria-hidden="true"
            onPlaying={() => setPlaying(true)}
            className="absolute inset-0 h-full w-full object-cover transition-opacity duration-[1400ms]"
            style={{ objectPosition: position, opacity: playing ? 1 : 0 }}
          >
            {/* added once the frame is in view: inserting a source into an empty video starts loading it */}
            {src && sources.map((v, i) => (
              <source
                key={v.src}
                src={v.src!}
                type={v.type}
                media={v.big ? BIG_SCREEN : undefined}
                onError={i === sources.length - 1 ? () => setPlaying(false) : undefined}
              />
            ))}
          </video>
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
