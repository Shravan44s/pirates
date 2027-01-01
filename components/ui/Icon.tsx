/** A small set of original line icons (24 x 24), drawn for this game. */

const P: Record<string, React.ReactNode> = {
  coin: (<><circle cx="12" cy="12" r="8.5" /><circle cx="12" cy="12" r="5.5" opacity=".6" /><path d="M12 8.5v7M10 10.2c0-.9.9-1.4 2-1.4s2 .5 2 1.3-.8 1.2-2 1.4-2 .6-2 1.4.9 1.4 2 1.4 2-.5 2-1.4" /></>),
  jewel: (<><path d="M7 4h10l4 5-9 11L3 9z" /><path d="M3 9h18M9 4l3 16 3-16M7 4l2 5m8-5-2 5" opacity=".7" /></>),
  diamond: (<><path d="M12 3 20 12 12 21 4 12z" /><path d="M4 12h16M12 3v18M8 7.5 12 12l4-4.5" opacity=".7" /></>),
  cutlass: (<><path d="M6 18 18.5 4.5c.6 3.6-1 7.6-4.5 10.5L10 18.5" /><path d="M4 16l4 4M3.5 20.5l2-2" /><path d="M8.5 15.5c1.5 1 2.8.8 3.5 0" /></>),
  pistol: (<><path d="M2.5 8.5h13l1-1.2h4v3.4h-9.2" /><path d="M11.3 10.7 10 12.5H8.6l-1.8 6.5H3.6l2-7.2-3.1-1.6z" /><path d="M9 12.5c.4 1.2 1.4 1.6 2.4 1.2" /><path d="M16.5 7.3V6" /></>),
  bomb: (<><circle cx="10" cy="14.5" r="6.5" /><path d="M13.5 9.5l1.6-1.6M14.2 7.2l1.6 1.6" /><path d="M15.6 7.6c.4-1.6 1.6-2.4 3-2.2" /><path d="M20 2.5v1.6M22 5h-1.6M21.3 3.2l-1 1" /><path d="M7.2 12.2a3.2 3.2 0 0 1 2.4-1.6" opacity=".6" /></>),
  shovel: (<><path d="M14 10 5 19M15.5 4.5l4 4M14 6l4 4-3 3c-1.6 1.6-4 1.6-5.6 0-1-1-1-2.6 0-3.6z" /><path d="M5 19l-1.5 1.5" /></>),
  round: (<><circle cx="12" cy="12" r="7" /><path d="M9 9.5a3.5 3.5 0 0 1 3-1.5" opacity=".6" /></>),
  chain: (<><circle cx="6" cy="12" r="4" /><circle cx="18" cy="12" r="4" /><path d="M10 12h4" strokeDasharray="1.5 1.5" /></>),
  grape: (<><circle cx="9" cy="9" r="3" /><circle cx="15" cy="9" r="3" /><circle cx="12" cy="14" r="3" /><circle cx="7" cy="15" r="2.4" /><circle cx="17" cy="15" r="2.4" /></>),
  fire: (<path d="M12 21c-4 0-6.5-2.6-6.5-6 0-3.8 3-5.6 3.5-9 2 1.2 3 3 3 5 1-.8 1.6-2 1.6-3.6 2.6 1.9 4.9 4.6 4.9 7.6 0 3.4-2.5 6-6.5 6z" />),
  sailUp: (<><path d="M12 2.5v19M5 4.5h14" /><path d="M6 4.5c-.6 3.5-.6 7 0 10.5h12c.6-3.5.6-7 0-10.5" /><path d="M9.5 11.5 12 9l2.5 2.5" /></>),
  sailDown: (<><path d="M12 2.5v19M5 4.5h14" /><path d="M6.5 4.5c-.4 1.5-.4 3 0 4.5h11c.4-1.5.4-3 0-4.5" /><path d="M9.5 13.5 12 16l2.5-2.5" /></>),
  anchor: (<><circle cx="12" cy="5" r="2" /><path d="M12 7v13M8 10h8M4.5 13.5C5 17.5 8 20 12 20s7-2.5 7.5-6.5M4.5 13.5 3 15m1.5-1.5L6 15m13.5-1.5L18 15m1.5-1.5L21 15" /></>),
  spyglass: (<><path d="M3 15.5 17 6l2.5 4L5.5 19.5z" /><path d="M7.5 12.5l2.5 4M12 9.5l2.5 4" opacity=".7" /><path d="M9 19l-2 3M11 18l1.5 3.5" /></>),
  map: (<><path d="M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2z" /><path d="M9 4v14M15 6v14" opacity=".6" /><path d="M16.5 10.5l2 2m0-2-2 2" /></>),
  gear: (<><circle cx="12" cy="12" r="3" /><path d="M12 2.5v3M12 18.5v3M21.5 12h-3M5.5 12h-3M18.7 5.3l-2.1 2.1M7.4 16.6l-2.1 2.1M18.7 18.7l-2.1-2.1M7.4 7.4 5.3 5.3" /><circle cx="12" cy="12" r="6.5" /></>),
  pause: (<><path d="M9 5v14M15 5v14" strokeWidth="2.6" /></>),
  fullscreen: (<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />),
  fullscreenExit: (<path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" />),
  close: (<path d="M6 6l12 12M18 6 6 18" />),
  back: (<path d="M15 5l-7 7 7 7" />),
  chevron: (<path d="M9 5l7 7-7 7" />),
  skull: (<><path d="M12 3c-4.4 0-7.5 3-7.5 7 0 2.4 1 4 2.5 5v3h10v-3c1.5-1 2.5-2.6 2.5-5 0-4-3.1-7-7.5-7z" /><circle cx="9" cy="11" r="1.6" /><circle cx="15" cy="11" r="1.6" /><path d="M10 18v3M14 18v3M12 14l-1 1.5h2z" /></>),
  ship: (<><path d="M3 15h18l-2.5 4.5h-13z" /><path d="M12 3v12M12 4l6 8h-6M12 6l-5 6h5" /></>),
  crew: (<><circle cx="9" cy="8" r="3" /><path d="M3.5 19c.8-3.4 3-5 5.5-5s4.7 1.6 5.5 5" /><circle cx="17" cy="9" r="2.4" opacity=".7" /><path d="M16 14c2.4 0 4 1.5 4.6 4.5" opacity=".7" /></>),
  heart: (<path d="M12 20s-7.5-4.4-7.5-10A4.3 4.3 0 0 1 12 7.4 4.3 4.3 0 0 1 19.5 10c0 5.6-7.5 10-7.5 10z" />),
  jump: (<><path d="M12 20V6M6.5 11.5 12 6l5.5 5.5" /><path d="M5 20h14" opacity=".6" /></>),
  dodge: (<><path d="M4 14a8 8 0 0 1 14.5-4.5" /><path d="M19 4.5v5h-5" /><path d="M8 19h8" opacity=".6" /></>),
  block: (<path d="M12 3l7.5 3v5.5c0 4.6-3.2 8-7.5 9.5-4.3-1.5-7.5-4.9-7.5-9.5V6z" />),
  hand: (<><path d="M8 12V5.5a1.5 1.5 0 0 1 3 0V11m0-6.5a1.5 1.5 0 0 1 3 0V11m0-5a1.5 1.5 0 0 1 3 0v7c0 4-2.5 7-6.5 7-2.6 0-4.2-1.4-5.5-3.4L4 14.2a1.5 1.5 0 0 1 2.4-1.7L8 14" /></>),
  chest: (<><path d="M4 11h16v8H4zM4 11c0-3.5 3.5-5 8-5s8 1.5 8 5" /><path d="M4 14h16" opacity=".6" /><rect x="10.5" y="12.5" width="3" height="3.5" rx=".6" /></>),
  flag: (<><path d="M5 21V4" /><path d="M5 4h12l-3 4 3 4H5" /></>),
  lock: (<><rect x="5" y="10.5" width="14" height="10" rx="2" /><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3" /></>),
  check: (<path d="M5 12.5l4.5 4.5L19 7.5" />),
  star: (<path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.8L12 16.8l-5.2 2.8 1-5.8-4.3-4.1 5.9-.8z" />),
  play: (<path d="M7 4.5v15l12-7.5z" />),
  home: (<><path d="M4 11 12 4l8 7" /><path d="M6 9.5V20h12V9.5" /></>),
  user: (<><circle cx="12" cy="8" r="4" /><path d="M4 21c1.4-4 4.4-6 8-6s6.6 2 8 6" /></>),
  trophy: (<><path d="M7 4h10v5a5 5 0 0 1-10 0z" /><path d="M7 6H4v1.5A3.5 3.5 0 0 0 7.5 11M17 6h3v1.5A3.5 3.5 0 0 1 16.5 11M12 14v3M8 20.5h8M9.5 17h5v3.5h-5z" /></>),
  book: (<><path d="M4 5.5C6.5 4 9.5 4 12 5.5 14.5 4 17.5 4 20 5.5v13c-2.5-1.5-5.5-1.5-8 0-2.5-1.5-5.5-1.5-8 0z" /><path d="M12 5.5v13" /></>),
  cannon: (<><path d="M4.5 8.8 17 7.2v5.6l-12.5-1.4z" /><path d="M17 6.2v7.6M19.5 8.2v3.6" /><circle cx="3.4" cy="10" r="1.4" /><circle cx="9" cy="15.6" r="3.4" /><circle cx="9" cy="15.6" r=".9" /><path d="M4 20h10" opacity=".5" /></>),
  wheel: (<><circle cx="12" cy="12" r="6" /><circle cx="12" cy="12" r="1.8" /><path d="M12 2v4M12 18v4M2 12h4M18 12h4M4.9 4.9l2.8 2.8M16.3 16.3l2.8 2.8M4.9 19.1l2.8-2.8M16.3 7.7l2.8-2.8" /></>),
  wind: (<path d="M3 9h11a3 3 0 1 0-3-3M3 14h15a3 3 0 1 1-3 3M3 11.5h7" />),
  target: (<><circle cx="12" cy="12" r="7" /><circle cx="12" cy="12" r="2" /><path d="M12 2v4M12 18v4M2 12h4M18 12h4" /></>),
  swords: (<><path d="M4 4l10 10M20 4 10 14" /><path d="M13 17l4 4M11 17l-4 4M15 15l3-1-1 3M9 15l-3-1 1 3" /></>),
  volume: (<><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" /><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11" /></>),
  eye: (<><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" /><circle cx="12" cy="12" r="3" /></>),
  share: (<><path d="M12 15V3.5M8 7.5l4-4 4 4" /><path d="M7 11H5.5v9.5h13V11H17" /></>),
  plusSquare: (<><rect x="4" y="4" width="16" height="16" rx="4" /><path d="M12 8.5v7M8.5 12h7" /></>),
  musket: (<><path d="M2 11.5h15.5l4-1.5v2.6l-4 .9H9.5" /><path d="M9.5 13.5 7 18H3.5l2.2-4.5" /><path d="M12 13.5c.3 1 1.2 1.4 2 1.1" /></>),
  blunderbuss: (<><path d="M2.5 10.5h11l5-3v7.5l-5-2.5h-3" /><path d="M10.5 12.5 8.5 18H5l2-5.5" /><path d="M20.5 8.5l1.5-1M20.5 11h1.8M20.5 13.5l1.5 1" /></>),
  compass: (<><circle cx="12" cy="12" r="9" /><path d="M15.5 8.5 13.3 13.3 8.5 15.5l2.2-4.8z" /></>),
  scroll: (<><path d="M6 4h11a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H8" /><path d="M6 4a2 2 0 0 0-2 2v1h4V6a2 2 0 0 0-2-2zM8 7v11a2 2 0 1 1-4 0v-1h4" /><path d="M11 9h5M11 12h5M11 15h3" opacity=".7" /></>),
  warn: (<><path d="M12 3.5 21.5 20h-19z" /><path d="M12 10v4.5M12 17.2v.3" strokeWidth="2.2" /></>),
  reload: (<><path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3" /><path d="M19.5 4.5v4h-4" /><circle cx="12" cy="12" r="2.4" /></>),
  skip: (<><path d="M4 5.5v13l8-6.5z" /><path d="M12 5.5v13l8-6.5z" /><path d="M21 5v14" /></>),
  xmark: (<><path d="M6 6l12 12M18 6 6 18" strokeWidth="2.6" /><circle cx="12" cy="12" r="10" opacity=".35" strokeDasharray="2 3" /></>),
  rotate: (<><rect x="7" y="3" width="10" height="18" rx="2" /><path d="M2.5 14A9.5 9.5 0 0 0 9 21.2M21.5 10A9.5 9.5 0 0 0 15 2.8" /><path d="M7 20l2 1.2-1 2M17 4l-2-1.2 1-2" /></>),
};

export type IconName = keyof typeof P;

export function Icon({ name, size = 20, className, strokeWidth = 1.7, title }: { name: string; size?: number | string; className?: string; strokeWidth?: number; title?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden={title ? undefined : true}
      role={title ? 'img' : undefined}
    >
      {title && <title>{title}</title>}
      {P[name] ?? P.star}
    </svg>
  );
}
