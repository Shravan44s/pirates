import { GalleonArt } from './GalleonArt';

export type SceneKind = 'hero' | 'sea' | 'story' | 'land' | 'treasure' | 'port' | 'characters' | 'ship' | 'portrait' | 'villain';

/**
 * Painted colour plates that stand in for the game's renders until they exist (and under them while they load): a sky,
 * a horizon and one strong silhouette each, lit like the shot they replace. Original art.
 */
export function Painted({ kind }: { kind: SceneKind }) {
  return (
    <div className="absolute inset-0" aria-hidden="true">
      <svg viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid slice" className="absolute inset-0 h-full w-full">
        {PLATES[kind]()}
      </svg>
      {(kind === 'hero' || kind === 'sea' || kind === 'ship') && (
        <div className={`absolute ${kind === 'hero' ? 'bottom-[14%] right-[4%] w-[min(60vw,900px)] max-sm:right-[-30%] max-sm:w-[130vw] max-sm:bottom-[34%]' : 'bottom-[10%] left-[8%] w-[min(50vw,760px)] max-sm:left-[-10%] max-sm:w-[110vw] max-sm:bottom-[38%]'}`}>
          <GalleonArt className={`h-auto w-full ${kind === 'hero' ? '' : '-scale-x-100'}`} />
        </div>
      )}
    </div>
  );
}

function Sky({ id, stops }: { id: string; stops: [number, string][] }) {
  return (
    <>
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          {stops.map(([o, c]) => <stop key={o} offset={o} stopColor={c} />)}
        </linearGradient>
      </defs>
      <rect width="1600" height="900" fill={`url(#${id})`} />
    </>
  );
}

function Glow({ x, y, r, color, o = 1 }: { x: number; y: number; r: number; color: string; o?: number }) {
  const id = `g${x}${y}${r}`;
  return (
    <>
      <defs>
        <radialGradient id={id}>
          <stop offset="0" stopColor={color} stopOpacity={o} />
          <stop offset="1" stopColor={color} stopOpacity="0" />
        </radialGradient>
      </defs>
      <circle cx={x} cy={y} r={r} fill={`url(#${id})`} />
    </>
  );
}

function Palm({ x, y, s = 1, lean = 1 }: { x: number; y: number; s?: number; lean?: number }) {
  const top = { x: x + 60 * lean * s, y: y - 300 * s };
  const fronds = [-150, -115, -70, -30, 10, 50, 95].map((a, i) => {
    const r = (a * Math.PI) / 180, len = (150 + (i % 2) * 40) * s;
    const ex = top.x + Math.cos(r) * len, ey = top.y + Math.sin(r) * len * 0.6 + 60 * s;
    return `M${top.x} ${top.y} Q ${(top.x + ex) / 2} ${Math.min(top.y, ey) - 50 * s} ${ex} ${ey}`;
  });
  return (
    <g fill="none" stroke="#07080a" strokeLinecap="round">
      <path d={`M${x} ${y} Q ${x + 10 * lean * s} ${y - 160 * s} ${top.x} ${top.y}`} strokeWidth={14 * s} />
      {fronds.map((d, i) => <path key={i} d={d} strokeWidth={10 * s} />)}
    </g>
  );
}

function Figure({ x, s = 1, hat = true, tone = '#07080a' }: { x: number; s?: number; hat?: boolean; tone?: string }) {
  return (
    <g transform={`translate(${x} 900) scale(${s})`} fill={tone}>
      <path d="M-120 0 C -110 -140 -90 -220 -60 -260 L 60 -260 C 90 -220 110 -140 120 0 Z" />
      <path d="M-62 -258 C -40 -300 40 -300 62 -258 L 40 -240 L -40 -240 Z" />
      <circle cx="0" cy="-320" r="44" />
      {hat && <path d="M-95 -350 C -60 -335 60 -335 95 -350 C 80 -330 60 -322 40 -320 C 30 -380 -30 -380 -40 -320 C -60 -322 -80 -330 -95 -350 Z" />}
    </g>
  );
}

const PLATES: Record<SceneKind, () => React.ReactNode> = {
  hero: () => (
    <>
      <Sky id="p-hero" stops={[[0, '#0a1526'], [0.35, '#27304a'], [0.55, '#8d4b4a'], [0.64, '#f09a55'], [0.645, '#ffd08a'], [0.65, '#3a3444'], [0.8, '#151b28'], [1, '#07090d']]} />
      <Glow x={980} y={585} r={520} color="#ffb870" o={0.55} />
      <circle cx="980" cy="560" r="46" fill="#fff1c8" opacity="0.95" />
      <path d="M-20 585 C 120 560 220 555 320 570 C 380 580 420 585 470 585 Z M1180 585 C 1240 570 1300 548 1380 552 C 1460 556 1540 575 1620 585 Z" fill="#231c2a" />
      <g stroke="#ffd79a" strokeLinecap="round" opacity="0.5">
        {Array.from({ length: 14 }, (_, i) => <path key={i} d={`M${980 - 30 - i * 8} ${600 + i * 18} h ${60 + i * 16}`} strokeWidth={2 + i * 0.2} opacity={1 - i / 15} />)}
      </g>
    </>
  ),
  sea: () => (
    <>
      <Sky id="p-sea" stops={[[0, '#142737'], [0.45, '#4d6470'], [0.6, '#c9a27a'], [0.605, '#e9c79a'], [0.61, '#2b4a57'], [1, '#07141b']]} />
      <Glow x={1250} y={520} r={420} color="#ffd9a0" o={0.35} />
      <g fill="#cfd6d6" opacity="0.18">
        <ellipse cx="1150" cy="560" rx="160" ry="40" />
        <ellipse cx="1290" cy="520" rx="110" ry="60" />
      </g>
      <Glow x={1240} y={560} r={120} color="#fff2c8" o={0.5} />
    </>
  ),
  ship: () => (
    <>
      <Sky id="p-ship" stops={[[0, '#0c1a26'], [0.5, '#2d4756'], [0.62, '#d99a62'], [0.625, '#f0c58a'], [0.63, '#1f3844'], [1, '#050d12']]} />
      <Glow x={400} y={560} r={500} color="#ffc27a" o={0.4} />
    </>
  ),
  story: () => (
    <>
      <Sky id="p-story" stops={[[0, '#04070b'], [0.4, '#141c27'], [0.62, '#2f3640'], [0.625, '#4a4f55'], [0.63, '#111820'], [1, '#04070a']]} />
      <Glow x={1180} y={300} r={420} color="#8fb0c8" o={0.25} />
      <path d="M1180 60 L 1150 210 L 1195 205 L 1140 390 L 1235 180 L 1188 188 L 1230 60 Z" fill="#dfeaf5" opacity="0.8" />
      <g fill="#05070a">
        {[[300, 1], [520, 0.7], [700, 0.5], [860, 0.42], [990, 0.34]].map(([x, s]) => (
          <g key={x} transform={`translate(${x} 566) scale(${s})`}>
            <path d="M-120 0 L 120 0 L 100 30 L -100 30 Z" />
            <path d="M-60 0 V -170 M0 0 V -210 M60 0 V -150" stroke="#05070a" strokeWidth="8" />
            <path d="M-95 -150 H -25 V -60 H -95 Z M-40 -190 H 40 V -80 H -40 Z M25 -130 H 95 V -50 H 25 Z" />
          </g>
        ))}
      </g>
      <g fill="#ff5a3a">{[[300, 560], [520, 562], [700, 563]].map(([x, y]) => <circle key={x} cx={x} cy={y} r="3" />)}</g>
    </>
  ),
  land: () => (
    <>
      <Sky id="p-land" stops={[[0, '#2a2030'], [0.35, '#8a4a3a'], [0.6, '#f2a45c'], [0.75, '#ffd79a'], [1, '#e0a060']]} />
      <Glow x={820} y={560} r={520} color="#ffe0a0" o={0.6} />
      <path d="M1000 640 L 1000 470 L 1040 470 L 1040 450 L 1070 450 L 1070 470 L 1120 470 L 1120 440 L 1150 440 L 1150 470 L 1300 470 L 1300 430 L 1380 430 L 1380 640 Z" fill="#3a2424" opacity="0.75" />
      <path d="M1340 430 V 340 M1340 345 L 1400 360 L 1340 380" stroke="#3a2424" strokeWidth="5" fill="#8a2b1d" opacity="0.8" />
      <path d="M0 700 C 300 640 600 660 900 690 C 1200 720 1400 680 1600 700 V 900 H 0 Z" fill="#0a0809" />
      <Palm x={180} y={720} s={1.5} lean={1} />
      <Palm x={330} y={720} s={1.05} lean={-0.6} />
      <Palm x={1460} y={720} s={1.35} lean={-1} />
      <Figure x={760} s={0.42} />
      <Figure x={900} s={0.46} hat={false} />
      <path d="M800 740 L 870 700" stroke="#ffe8b0" strokeWidth="3" strokeLinecap="round" opacity="0.9" />
    </>
  ),
  treasure: () => (
    <>
      <Sky id="p-tre" stops={[[0, '#070605'], [0.5, '#1d130b'], [1, '#0b0705']]} />
      <Glow x={800} y={520} r={560} color="#ffb450" o={0.45} />
      <g transform="translate(800 520) rotate(-6)">
        <rect x="-360" y="-230" width="720" height="460" rx="10" fill="#d9bd85" opacity="0.92" />
        <rect x="-360" y="-230" width="720" height="460" rx="10" fill="none" stroke="#6b4a22" strokeWidth="6" opacity="0.5" />
        <path d="M-220 -40 C -160 -160 60 -190 180 -110 C 280 -40 240 120 100 160 C -40 200 -260 120 -220 -40 Z" fill="#a99a62" stroke="#4a3216" strokeWidth="5" />
        <path d="M-300 160 C -180 60 -40 120 60 40" fill="none" stroke="#8a2b1d" strokeWidth="6" strokeDasharray="4 18" strokeLinecap="round" />
        <path d="M40 10 L 90 60 M90 10 L 40 60" stroke="#8a2b1d" strokeWidth="12" strokeLinecap="round" />
      </g>
      <rect width="1600" height="900" fill="#000" opacity="0.15" />
    </>
  ),
  port: () => (
    <>
      <Sky id="p-port" stops={[[0, '#060a14'], [0.5, '#13203a'], [0.66, '#3a3c55'], [0.67, '#0d1626'], [1, '#04070d']]} />
      <g stroke="#04060b" strokeWidth="6">
        {[180, 260, 420, 1180, 1290, 1420].map((x, i) => <path key={x} d={`M${x} 600 V ${250 + (i % 3) * 40}`} />)}
      </g>
      <path d="M0 610 L 560 610 L 580 560 L 700 560 L 720 520 L 820 520 L 840 570 L 1000 570 L 1020 600 L 1600 600 V 640 H 0 Z" fill="#04060b" />
      {[[610, 548], [660, 548], [760, 505], [790, 505], [880, 560], [940, 560], [300, 595], [1250, 590]].map(([x, y]) => (
        <g key={`${x}${y}`}>
          <Glow x={x} y={y} r={40} color="#ffb45a" o={0.7} />
          <circle cx={x} cy={y} r="4" fill="#ffd28a" />
          <path d={`M${x} ${650 + (y % 20)} v 120`} stroke="#ffb45a" strokeWidth="3" opacity="0.25" />
        </g>
      ))}
    </>
  ),
  portrait: () => (
    <>
      <Sky id="p-por" stops={[[0, '#0d1d22'], [0.7, '#173138'], [1, '#081114']]} />
      <Glow x={1050} y={300} r={700} color="#ffae60" o={0.35} />
      <Figure x={800} s={2.3} tone="#040607" />
    </>
  ),
  villain: () => (
    <>
      <Sky id="p-vil" stops={[[0, '#1a0a0a'], [0.7, '#2c1010'], [1, '#0c0505']]} />
      <Glow x={560} y={280} r={700} color="#ff5a3a" o={0.3} />
      <Figure x={800} s={2.3} tone="#050304" />
    </>
  ),
  characters: () => (
    <>
      <Sky id="p-chr" stops={[[0, '#081418'], [0.6, '#10262c'], [1, '#050a0c']]} />
      <Glow x={800} y={380} r={620} color="#ff9a50" o={0.25} />
      <Figure x={360} s={1.1} tone="#030506" />
      <Figure x={1240} s={1.05} tone="#030506" />
      <Figure x={800} s={1.35} tone="#020304" />
    </>
  ),
};
