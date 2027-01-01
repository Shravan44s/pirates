import { ISLANDS } from '@game/story/data';
import { BIOME_TINT, WORLD, coastline, smoothPath } from '@/components/game/mapGeo';

/** The Gilded Reach drawn as an old sea chart, from the same island data the game uses. */
export function ReachMap() {
  const w = WORLD.maxX - WORLD.minX, h = WORLD.maxZ - WORLD.minZ;
  const vb = `${WORLD.minX} ${-WORLD.maxZ} ${w} ${h}`;
  const rose = { x: WORLD.maxX - 520, y: -WORLD.minZ - 560 };
  const route = ['gulls-rest', 'blackwater', 'smugglers-key', 'ashfall', 'fort-sovereign', 'bonewater', 'emerald-crest', 'storms-eye']
    .map((id) => ISLANDS.find((i) => i.id === id)!)
    .map((i) => `${i.x} ${-i.z}`);
  return (
    <div className="parchment relative overflow-hidden rounded-[28px] p-2 sm:p-3">
      <svg viewBox={vb} className="h-auto w-full" role="img" aria-label="Chart of the Gilded Reach">
        <defs>
          <pattern id="rm-hatch" width="60" height="60" patternUnits="userSpaceOnUse" patternTransform="rotate(35)">
            <path d="M0 0 L0 60" stroke="#6b4a22" strokeWidth="6" opacity="0.12" />
          </pattern>
        </defs>
        {/* rhumb lines */}
        <g stroke="#6b4a22" strokeWidth="4" opacity="0.18">
          {Array.from({ length: 16 }, (_, i) => {
            const a = (i / 16) * Math.PI * 2;
            return <path key={i} d={`M${rose.x} ${rose.y} L${rose.x + Math.cos(a) * 9000} ${rose.y + Math.sin(a) * 9000}`} />;
          })}
        </g>
        {/* route */}
        <path d={`M${route.join(' L')}`} fill="none" stroke="#8a2b1d" strokeWidth="14" strokeDasharray="10 46" strokeLinecap="round" opacity="0.55" />
        {ISLANDS.map((i) => {
          const pts = coastline(i).map(([x, z]) => [i.x + x, -(i.z + z)] as [number, number]);
          const shoal = coastline(i).map(([x, z]) => [i.x + x * 1.28, -(i.z + z * 1.28)] as [number, number]);
          return (
            <g key={i.id}>
              <path d={smoothPath(shoal)} fill="none" stroke="#5a7d7a" strokeWidth="7" strokeDasharray="4 22" opacity="0.5" />
              <path d={smoothPath(pts)} fill={BIOME_TINT[i.biome]} fillOpacity="0.55" stroke="#3b2812" strokeWidth="11" />
              <path d={smoothPath(pts)} fill="url(#rm-hatch)" />
              {i.port && <circle cx={i.x} cy={-i.z} r="30" fill="#8a2b1d" stroke="#f1e4c6" strokeWidth="8" />}
              <text
                x={i.x}
                y={-i.z + i.radius + 120}
                textAnchor="middle"
                fontFamily="var(--font-cinzel)"
                fontWeight="700"
                fontSize="96"
                fill="#2b1d0e"
                letterSpacing="6"
              >
                {i.name}
              </text>
              <g transform={`translate(${i.x - (i.danger - 1) * 30} ${-i.z + i.radius + 180})`}>
                {Array.from({ length: i.danger }, (_, k) => (
                  <circle key={k} cx={k * 60} cy="0" r="14" fill="#8a2b1d" opacity="0.75" />
                ))}
              </g>
            </g>
          );
        })}
        {/* compass rose */}
        <g transform={`translate(${rose.x} ${rose.y})`} opacity="0.85">
          <circle r="250" fill="none" stroke="#3b2812" strokeWidth="6" />
          <circle r="225" fill="none" stroke="#3b2812" strokeWidth="3" strokeDasharray="6 18" />
          {[0, 90, 180, 270].map((a) => (
            <g key={a} transform={`rotate(${a})`}>
              <path d="M0 -330 L -44 -40 L 0 0 Z" fill="#3b2812" />
              <path d="M0 -330 L 44 -40 L 0 0 Z" fill="#c9a062" stroke="#3b2812" strokeWidth="4" />
            </g>
          ))}
          {[45, 135, 225, 315].map((a) => (
            <g key={a} transform={`rotate(${a})`}>
              <path d="M0 -190 L -28 -30 L 0 0 Z" fill="#6b4a22" />
              <path d="M0 -190 L 28 -30 L 0 0 Z" fill="#e0c48e" stroke="#6b4a22" strokeWidth="3" />
            </g>
          ))}
          <text y="-360" textAnchor="middle" fontFamily="var(--font-pirata)" fontSize="120" fill="#3b2812">N</text>
        </g>
        {/* cartouche */}
        <g transform={`translate(${WORLD.minX + 160} ${-WORLD.maxZ + 260})`}>
          <text fontFamily="var(--font-pirata)" fontSize="230" fill="#2b1d0e">The Gilded Reach</text>
          <text y="120" fontFamily="var(--font-cinzel)" fontSize="70" letterSpacing="14" fill="#5a4020">EIGHT ISLANDS · ONE CROWN</text>
        </g>
      </svg>
    </div>
  );
}
