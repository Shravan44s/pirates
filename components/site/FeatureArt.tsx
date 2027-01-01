/** Engraving-style gold line art for the four pillars on the landing page. Original drawings. */

const S = { fill: 'none', stroke: 'url(#fa-gold)', strokeWidth: 2.4, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;

function Defs() {
  return (
    <defs>
      <linearGradient id="fa-gold" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#fff0bd" />
        <stop offset="0.5" stopColor="#e8b64c" />
        <stop offset="1" stopColor="#a8721f" />
      </linearGradient>
      <radialGradient id="fa-glow">
        <stop offset="0" stopColor="#ffd77a" stopOpacity="0.9" />
        <stop offset="1" stopColor="#ffb347" stopOpacity="0" />
      </radialGradient>
    </defs>
  );
}

export function SailArt() {
  const spokes = Array.from({ length: 8 }, (_, i) => (i * Math.PI) / 4);
  return (
    <svg viewBox="0 0 240 240" className="h-full w-full" aria-hidden="true">
      <Defs />
      <g opacity="0.45" {...S} strokeWidth={1.6}>
        <path d="M14 70 C 50 60 70 78 110 66" />
        <path d="M24 92 C 60 84 84 100 126 88" />
        <path d="M130 176 C 160 168 190 184 228 172" />
        <path d="M118 198 C 150 190 176 206 214 196" />
      </g>
      <g style={{ transformOrigin: '120px 120px', animation: 'spin-slow 40s linear infinite' }}>
        <circle cx="120" cy="120" r="58" {...S} strokeWidth={5} />
        <circle cx="120" cy="120" r="50" {...S} strokeWidth={1.4} opacity={0.7} />
        <circle cx="120" cy="120" r="15" {...S} strokeWidth={4} />
        <circle cx="120" cy="120" r="5" fill="#e8b64c" />
        {spokes.map((a, i) => {
          const c = Math.cos(a), s = Math.sin(a);
          return (
            <g key={i}>
              <path d={`M${120 + c * 15} ${120 + s * 15} L${120 + c * 76} ${120 + s * 76}`} {...S} strokeWidth={4} />
              <path d={`M${120 + c * 78} ${120 + s * 78} L${120 + c * 96} ${120 + s * 96}`} {...S} strokeWidth={9} />
            </g>
          );
        })}
      </g>
    </svg>
  );
}

export function FightArt() {
  return (
    <svg viewBox="0 0 240 240" className="h-full w-full" aria-hidden="true">
      <Defs />
      {/* smoke */}
      <g {...S} strokeWidth={1.8} opacity={0.6}>
        <circle cx="196" cy="84" r="16"><animate attributeName="r" dur="3s" values="12;20;12" repeatCount="indefinite" /></circle>
        <circle cx="214" cy="62" r="11"><animate attributeName="r" dur="3.4s" values="9;15;9" repeatCount="indefinite" /></circle>
        <circle cx="178" cy="60" r="9"><animate attributeName="r" dur="2.6s" values="7;12;7" repeatCount="indefinite" /></circle>
      </g>
      {/* flash */}
      <circle cx="176" cy="100" r="26" fill="url(#fa-glow)"><animate attributeName="opacity" dur="1.8s" values="0.2;1;0.2" repeatCount="indefinite" /></circle>
      <path d="M170 100 L196 88 L186 100 L200 108 Z" fill="#ffd77a" opacity="0.85" />
      {/* barrel */}
      <path d="M44 138 L160 92 L168 108 L56 160 Z" {...S} strokeWidth={3} />
      <path d="M150 96 L158 116 M104 114 L112 134 M70 128 L78 148" {...S} />
      <path d="M160 90 C 170 88 174 104 168 110" {...S} strokeWidth={3} />
      <circle cx="46" cy="150" r="9" {...S} strokeWidth={3} />
      {/* carriage */}
      <path d="M48 164 L128 132 L140 160 L60 190 Z" {...S} />
      <circle cx="74" cy="192" r="18" {...S} strokeWidth={3} />
      <circle cx="74" cy="192" r="5" {...S} />
      <circle cx="128" cy="170" r="18" {...S} strokeWidth={3} />
      <circle cx="128" cy="170" r="5" {...S} />
      {/* cannonballs */}
      <circle cx="34" cy="206" r="8" {...S} />
      <circle cx="50" cy="212" r="8" {...S} />
      <circle cx="42" cy="198" r="8" {...S} />
      <path d="M16 222 L224 222" {...S} strokeWidth={1.4} opacity={0.5} />
    </svg>
  );
}

export function DigArt() {
  return (
    <svg viewBox="0 0 240 240" className="h-full w-full" aria-hidden="true">
      <Defs />
      <circle cx="132" cy="150" r="70" fill="url(#fa-glow)" opacity="0.5"><animate attributeName="opacity" dur="3.6s" values="0.25;0.6;0.25" repeatCount="indefinite" /></circle>
      {/* rays from the chest */}
      <g {...S} strokeWidth={1.4} opacity={0.55}>
        <path d="M132 118 L132 70 M108 122 L84 84 M156 122 L180 84 M96 136 L60 116 M168 136 L204 116" />
      </g>
      {/* chest */}
      <path d="M92 150 L172 150 L172 194 L92 194 Z" {...S} strokeWidth={3} />
      <path d="M92 150 C 92 124 172 124 172 150" {...S} strokeWidth={3} />
      <path d="M92 164 L172 164 M112 130 L112 194 M152 130 L152 194" {...S} />
      <rect x="126" y="158" width="12" height="14" rx="2" {...S} />
      {/* coins spilling */}
      <g {...S} strokeWidth={1.8}>
        <ellipse cx="184" cy="200" rx="8" ry="3.5" />
        <ellipse cx="196" cy="206" rx="8" ry="3.5" />
        <ellipse cx="80" cy="204" rx="8" ry="3.5" />
      </g>
      {/* sand */}
      <path d="M18 206 C 60 184 100 196 132 194 C 168 192 196 180 226 204 L226 222 L18 222 Z" {...S} strokeWidth={2} />
      <g fill="#e8b64c" opacity="0.5">
        <circle cx="40" cy="212" r="1.2" /><circle cx="70" cy="216" r="1.2" /><circle cx="150" cy="214" r="1.2" /><circle cx="204" cy="214" r="1.2" />
      </g>
      {/* shovel */}
      <path d="M40 46 L86 170" {...S} strokeWidth={4} />
      <path d="M32 40 L48 34 M36 30 C 30 36 38 52 50 48 C 56 44 50 28 36 30" {...S} strokeWidth={2.4} />
      <path d="M78 164 L100 156 L108 190 C 100 204 86 204 80 196 Z" {...S} strokeWidth={3} />
      {/* X */}
      <path d="M180 48 L204 72 M204 48 L180 72" stroke="#c0392b" strokeWidth="5" strokeLinecap="round" />
    </svg>
  );
}

export function UpgradeArt() {
  const ship = (s: number, x: number, y: number, masts: number) => (
    <g transform={`translate(${x} ${y}) scale(${s})`}>
      <path d="M-44 -4 L-30 -2 L36 -2 L44 -10 L42 2 C 36 12 20 16 0 16 C -20 16 -32 12 -38 4 Z" {...S} strokeWidth={2.4 / s} />
      {Array.from({ length: masts }, (_, i) => {
        const mx = masts === 1 ? 0 : -22 + (44 / (masts - 1)) * i;
        return (
          <g key={i}>
            <path d={`M${mx} -2 L${mx} -64`} {...S} strokeWidth={2.2 / s} />
            <path d={`M${mx - 11} -58 L${mx + 11} -58 Q${mx + 15} -48 ${mx + 12} -38 L${mx - 12} -38 Q${mx - 15} -48 ${mx - 11} -58 Z`} {...S} strokeWidth={1.8 / s} />
            <path d={`M${mx - 14} -34 L${mx + 14} -34 Q${mx + 19} -20 ${mx + 15} -8 L${mx - 15} -8 Q${mx - 19} -20 ${mx - 14} -34 Z`} {...S} strokeWidth={1.8 / s} />
          </g>
        );
      })}
    </g>
  );
  return (
    <svg viewBox="0 0 240 240" className="h-full w-full" aria-hidden="true">
      <Defs />
      <path d="M20 196 C 70 186 170 186 222 196" {...S} strokeWidth={1.4} opacity={0.5} />
      <g opacity="0.45">{ship(0.55, 42, 186, 1)}</g>
      <g opacity="0.7">{ship(0.8, 100, 184, 2)}</g>
      {ship(1.15, 180, 180, 3)}
      <path d="M40 96 C 80 60 130 50 176 58" {...S} strokeDasharray="4 7" />
      <path d="M168 48 L180 58 L166 66" {...S} />
      <g fill="#e8b64c">
        <circle cx="40" cy="96" r="3" />
      </g>
    </svg>
  );
}
