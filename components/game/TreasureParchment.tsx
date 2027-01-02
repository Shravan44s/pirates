import type { HudState } from '@game/ui-bridge/store';

export type TreasureMapData = NonNullable<HudState['treasureMap']>;

const INK = '#3b2510';
const RED = '#8a2414';
const W = 1000, H = 720;

/** Which little drawing a landmark gets, from the words in its name. */
function iconFor(name: string): string {
  const n = name.toLowerCase();
  const table: [RegExp, string][] = [
    [/palm|tree|grove|jungle/, 'palm'], [/wreck|mast|hull|keel|ship|anchor/, 'wreck'], [/skull|bone|grave|cross/, 'skull'],
    [/tower|fort|watch|wall|bastion|cannon|battery/, 'tower'], [/fall|spring|pool|stream|river|lagoon|well/, 'water'],
    [/temple|ruin|idol|shrine|statue|arch/, 'temple'], [/volcan|crater|vent|ash|lava/, 'volcano'], [/hut|camp|village|shack|stilt/, 'hut'],
    [/cave|grotto|hollow/, 'cave'], [/rock|stone|boulder|cliff|crag|tooth|peak/, 'rock'],
  ];
  return table.find(([re]) => re.test(n))?.[1] ?? 'hill';
}

/** Small hand-inked landmarks, drawn in a 40 x 40 box centred on 0,0. */
function Landmark({ kind }: { kind: string }) {
  const s = { fill: 'none', stroke: INK, strokeWidth: 2.4, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;
  switch (kind) {
    case 'palm': return <g {...s}><path d="M-2 18 Q 0 2 4 -8" /><path d="M4 -8 Q -8 -16 -16 -8 M4 -8 Q 0 -20 -8 -22 M4 -8 Q 14 -20 20 -12 M4 -8 Q 16 -6 18 4 M4 -8 Q -4 -2 -10 6" /><path d="M-12 18 h 22" /></g>;
    case 'wreck': return <g {...s}><path d="M-18 8 Q 0 18 18 6 L 14 0 L -16 2 Z" /><path d="M-2 2 L 6 -20 M 6 -20 L 14 -12" /><path d="M-22 14 q 6 -3 12 0 t 12 0 t 12 0 t 12 0" strokeWidth="1.6" /></g>;
    case 'skull': return <g {...s}><path d="M-10 4 C -16 -12 16 -12 10 4 L 8 10 H -8 Z" /><circle cx="-4" cy="-2" r="2.6" fill={INK} /><circle cx="4" cy="-2" r="2.6" fill={INK} /><path d="M-3 10 v 4 M3 10 v 4" /></g>;
    case 'tower': return <g {...s}><path d="M-8 18 L -6 -12 H 6 L 8 18 Z" /><path d="M-9 -12 v -6 h 4 v 3 h 3 v -3 h 4 v 3 h 3 v -3 h 4 v 6" /><path d="M-2 4 h 4 v 6 h -4 z" /></g>;
    case 'water': return <g {...s}><path d="M-6 -20 C -6 -6 -2 0 -2 8" /><path d="M4 -20 C 4 -6 0 0 0 8" /><path d="M-18 12 q 6 -4 12 0 t 12 0 t 12 0" /><path d="M-14 18 q 6 -4 12 0 t 12 0" strokeWidth="1.6" /></g>;
    case 'temple': return <g {...s}><path d="M-18 -8 L 0 -20 L 18 -8 Z" /><path d="M-14 -8 V 14 M -5 -8 V 14 M 5 -8 V 14 M 14 -8 V 14" /><path d="M-20 16 h 40" /></g>;
    case 'volcano': return <g {...s}><path d="M-20 16 L -6 -10 H 6 L 20 16" /><path d="M-6 -10 q 6 4 12 0" /><path d="M-2 -14 q -4 -6 2 -10 q 6 -4 2 -10 M 4 -14 q 4 -4 0 -8" strokeWidth="1.6" /></g>;
    case 'hut': return <g {...s}><path d="M-16 0 L 0 -16 L 16 0" /><path d="M-12 0 V 16 H 12 V 0" /><path d="M-3 16 V 7 h 6 v 9" /></g>;
    case 'cave': return <g {...s}><path d="M-20 16 C -18 -14 18 -14 20 16" /><path d="M-8 16 C -8 2 8 2 8 16" fill={INK} fillOpacity=".75" /></g>;
    case 'rock': return <g {...s}><path d="M-18 14 L -12 -4 L -2 -14 L 10 -8 L 18 14 Z" /><path d="M-2 -14 L 0 2 L 10 -8 M0 2 L -12 -4" strokeWidth="1.6" /></g>;
    default: return <g {...s}><path d="M-18 12 Q -6 -14 6 -6 Q 14 -2 18 12" /><path d="M-10 4 l 4 -3 M 2 0 l 4 -3" strokeWidth="1.6" /></g>;
  }
}

function smooth(pts: [number, number][]) {
  const n = pts.length;
  if (n < 3) return '';
  let d = `M${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)}`;
  for (let i = 0; i < n; i++) {
    const p0 = pts[(i - 1 + n) % n], p1 = pts[i], p2 = pts[(i + 1) % n], p3 = pts[(i + 2) % n];
    d += `C${(p1[0] + (p2[0] - p0[0]) / 6).toFixed(1)} ${(p1[1] + (p2[1] - p0[1]) / 6).toFixed(1)} ${(p2[0] - (p3[0] - p1[0]) / 6).toFixed(1)} ${(p2[1] - (p3[1] - p1[1]) / 6).toFixed(1)} ${p2[0].toFixed(1)} ${p2[1].toFixed(1)}`;
  }
  return d + 'Z';
}

/** A ragged, burnt paper edge (deterministic, so it does not shimmer between renders). */
const EDGE = (() => {
  const pts: string[] = [];
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const side = (x0: number, y0: number, x1: number, y1: number, nx: number, ny: number) => {
    for (let i = 0; i < 18; i++) {
      const t = i / 18, j = (rnd() - 0.5) * 14;
      pts.push(`${(x0 + (x1 - x0) * t + nx * j).toFixed(1)} ${(y0 + (y1 - y0) * t + ny * j).toFixed(1)}`);
    }
  };
  side(14, 14, W - 14, 14, 0, 1); side(W - 14, 14, W - 14, H - 14, 1, 0); side(W - 14, H - 14, 14, H - 14, 0, 1); side(14, H - 14, 14, 14, 1, 0);
  return `M${pts.join(' L')} Z`;
})();

/**
 * The treasure map in hand, drawn as aged parchment: the island, its landmarks with little inked icons, the dotted circle
 * the chest is somewhere inside, the clue in a quick hand, a compass rose, and a red X once the chest is found.
 * `you`: the player's position in world metres, marked when it falls on the map.
 */
export function TreasureParchment({ map, you, className }: { map: TreasureMapData; you?: { x: number; z: number; heading?: number }; className?: string }) {
  const world = map.outline?.length ? map.outline : [...map.landmarks, { x: map.x - map.radius, z: map.z - map.radius }, { x: map.x + map.radius, z: map.z + map.radius }];
  const minX = Math.min(...world.map((p) => p.x)), maxX = Math.max(...world.map((p) => p.x));
  const minZ = Math.min(...world.map((p) => p.z)), maxZ = Math.max(...world.map((p) => p.z));
  const cx = (minX + maxX) / 2, cz = (minZ + maxZ) / 2;
  // Leave the top for the title and the bottom band for the clue.
  const s = Math.min((W * 0.7) / Math.max(1, maxX - minX), (H * 0.56) / Math.max(1, maxZ - minZ));
  const P = (x: number, z: number): [number, number] => [W / 2 + (x - cx) * s, H * 0.47 + (z - cz) * s];
  const coast = map.outline?.length ? map.outline.map((p) => P(p.x, p.z)) : null;
  const [ox, oy] = P(cx, cz);
  const ring = (k: number) => coast?.map(([x, y]) => [ox + (x - ox) * k, oy + (y - oy) * k] as [number, number]);
  const [tx, ty] = P(map.x, map.z);
  const tr = Math.max(26, map.radius * s);
  const near = [...map.landmarks].sort((a, b) => Math.hypot(a.x - map.x, a.z - map.z) - Math.hypot(b.x - map.x, b.z - map.z))[0];
  const me = you ? P(you.x, you.z) : null;
  const meOn = me && me[0] > 40 && me[0] < W - 40 && me[1] > 40 && me[1] < H - 40;

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className={className} role="img" aria-label={`Treasure map: ${map.title}. ${map.clue}`}>
      <defs>
        <radialGradient id="tp-paper" cx="50%" cy="45%" r="75%">
          <stop offset="0" stopColor="#f3e3bd" />
          <stop offset="0.6" stopColor="#e3c891" />
          <stop offset="0.92" stopColor="#b88c4f" />
          <stop offset="1" stopColor="#6b4420" />
        </radialGradient>
        <filter id="tp-rough" x="-5%" y="-5%" width="110%" height="110%">
          <feTurbulence type="fractalNoise" baseFrequency="0.035" numOctaves="3" seed="4" result="n" />
          <feDisplacementMap in="SourceGraphic" in2="n" scale="5" />
        </filter>
        <filter id="tp-stain">
          <feTurbulence type="fractalNoise" baseFrequency="0.012 0.02" numOctaves="4" seed="9" />
          <feColorMatrix values="0 0 0 0 .42  0 0 0 0 .28  0 0 0 0 .12  0 0 0 .5 -.12" />
          <feComposite in2="SourceGraphic" operator="in" />
        </filter>
        <pattern id="tp-hatch" width="9" height="9" patternUnits="userSpaceOnUse" patternTransform="rotate(38)">
          <path d="M0 0 V9" stroke={INK} strokeWidth="1.1" opacity=".28" />
        </pattern>
        <clipPath id="tp-clip"><path d={EDGE} /></clipPath>
      </defs>

      {/* the sheet */}
      <path d={EDGE} fill="url(#tp-paper)" />
      <g clipPath="url(#tp-clip)">
        <rect width={W} height={H} fill="#000" filter="url(#tp-stain)" />
        <path d={`M ${W * 0.33} 0 V ${H} M ${W * 0.66} 0 V ${H} M 0 ${H * 0.5} H ${W}`} stroke="#7a5428" strokeWidth="2" opacity=".18" />
      </g>
      <path d={EDGE} fill="none" stroke="#4a2c10" strokeWidth="3" opacity=".55" />

      <g filter="url(#tp-rough)">
        {/* sea lines round the coast */}
        {coast && [1.1, 1.2, 1.32].map((k, i) => <path key={k} d={smooth(ring(k)!)} fill="none" stroke={INK} strokeWidth={1.4} opacity={0.45 - i * 0.12} strokeDasharray={i ? '2 7' : undefined} />)}
        {/* the island */}
        {coast && (
          <>
            <path d={smooth(coast)} fill="#d2b377" />
            <path d={smooth(ring(0.82)!)} fill="#b9a063" opacity=".55" />
            <path d={smooth(coast)} fill="url(#tp-hatch)" />
            <path d={smooth(coast)} fill="none" stroke={INK} strokeWidth="3.2" strokeLinejoin="round" />
          </>
        )}

        {/* the way from the nearest landmark to the search circle */}
        {near && (() => {
          const [lx, ly] = P(near.x, near.z);
          const dx = tx - lx, dy = ty - ly, d = Math.hypot(dx, dy) || 1;
          const ex = tx - (dx / d) * tr, ey = ty - (dy / d) * tr;
          return d > tr + 20 ? <path d={`M${lx} ${ly} Q ${(lx + ex) / 2 + dy * 0.18} ${(ly + ey) / 2 - dx * 0.18} ${ex} ${ey}`} fill="none" stroke={RED} strokeWidth="2.6" strokeDasharray="2 9" strokeLinecap="round" /> : null;
        })()}

        {/* search circle */}
        <circle cx={tx} cy={ty} r={tr} fill={RED} fillOpacity=".07" stroke={RED} strokeWidth="2.6" strokeDasharray="3 8" strokeLinecap="round" />

        {/* landmarks */}
        {map.landmarks.map((l, i) => {
          const [x, y] = P(l.x, l.z);
          const leftSide = x > W * 0.62;
          return (
            <g key={`${l.name}${i}`} transform={`translate(${x} ${y})`}>
              <Landmark kind={iconFor(l.name)} />
              <text x={leftSide ? -26 : 26} y="6" textAnchor={leftSide ? 'end' : 'start'} fontFamily="var(--font-fell), Georgia, serif" fontStyle="italic" fontSize="21" fill={INK}>{l.name}</text>
            </g>
          );
        })}

        {/* found: the X */}
        {map.found && (
          <g transform={`translate(${tx} ${ty})`}>
            <path d="M-22 -22 L 22 22 M22 -22 L -22 22" stroke={RED} strokeWidth="9" strokeLinecap="round" />
          </g>
        )}

        {/* you */}
        {meOn && (
          <g transform={`translate(${me![0]} ${me![1]}) rotate(${((Math.PI - (you?.heading ?? 0)) * 180) / Math.PI})`}>
            <circle r="15" fill="#f3e3bd" stroke={INK} strokeWidth="2" />
            <path d="M0 -10 L 7 7 L 0 3 L -7 7 Z" fill={INK} />
          </g>
        )}

        {/* compass rose */}
        <g transform={`translate(${W - 96} 104)`} stroke={INK} fill="none">
          <circle r="46" strokeWidth="1.6" />
          <circle r="38" strokeWidth="1" strokeDasharray="2 5" />
          {[0, 90, 180, 270].map((a) => <g key={a} transform={`rotate(${a})`}><path d="M0 -58 L -8 -8 L 0 0 Z" fill={INK} /><path d="M0 -58 L 8 -8 L 0 0 Z" fill="#e6cf9c" strokeWidth="1.4" /></g>)}
          {[45, 135, 225, 315].map((a) => <g key={a} transform={`rotate(${a})`}><path d="M0 -34 L -5 -5 L 5 -5 Z" fill={INK} opacity=".7" stroke="none" /></g>)}
          <text y="-66" textAnchor="middle" fontFamily="var(--font-fell), Georgia, serif" fontSize="22" fill={INK} stroke="none">N</text>
        </g>

        {/* title */}
        <text x="58" y="84" fontFamily="var(--font-fell), Georgia, serif" fontSize="40" fill={INK}>{map.title}</text>
        <text x="60" y="114" fontFamily="var(--font-fell), Georgia, serif" fontStyle="italic" fontSize="21" fill={INK} opacity=".75">{map.island}</text>
      </g>

      {/* the clue, in a hurried hand */}
      <foreignObject x="60" y={H - 168} width={W - 120} height="128">
        <p style={{ fontFamily: 'var(--font-caveat), cursive', fontWeight: 600, fontSize: 31, lineHeight: 1.08, color: '#4a1e10', margin: 0, textAlign: 'center' }}>{map.clue}</p>
      </foreignObject>

      {map.found && (
        <g transform={`translate(${W - 150} ${H - 210}) rotate(-12)`}>
          <rect x="-86" y="-30" width="172" height="58" rx="6" fill="none" stroke={RED} strokeWidth="4" opacity=".85" />
          <text textAnchor="middle" y="12" fontFamily="var(--font-fell), Georgia, serif" fontSize="34" letterSpacing="4" fill={RED} opacity=".9">FOUND</text>
        </g>
      )}
    </svg>
  );
}
