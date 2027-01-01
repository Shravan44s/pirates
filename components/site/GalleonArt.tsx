/**
 * A three-masted galleon, backlit by a low sun: a dark silhouette with warm light glowing through the canvas and a gold rim
 * on the sun side. Drawn facing left; original art.
 */
export function GalleonArt({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 600 470" className={className} aria-hidden="true">
      <defs>
        <linearGradient id="gl-sail" x1="0" y1="0" x2="1" y2="0.3">
          <stop offset="0" stopColor="#a5582f" />
          <stop offset="0.4" stopColor="#4d2a26" />
          <stop offset="1" stopColor="#1c1118" />
        </linearGradient>
        <linearGradient id="gl-sail-hi" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#e08a48" />
          <stop offset="0.45" stopColor="#6a3528" />
          <stop offset="1" stopColor="#21141a" />
        </linearGradient>
        <linearGradient id="gl-hull" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#1d1218" />
          <stop offset="1" stopColor="#050407" />
        </linearGradient>
        <linearGradient id="gl-rim" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#ffd58a" stopOpacity="0.95" />
          <stop offset="0.35" stopColor="#ffb35c" stopOpacity="0.25" />
          <stop offset="1" stopColor="#ffb35c" stopOpacity="0" />
        </linearGradient>
        <radialGradient id="gl-lamp">
          <stop offset="0" stopColor="#fff0c0" />
          <stop offset="0.4" stopColor="#ffb347" stopOpacity="0.9" />
          <stop offset="1" stopColor="#ff8a3d" stopOpacity="0" />
        </radialGradient>
      </defs>

      {/* rigging: stays and shrouds */}
      <g stroke="#1a1016" strokeWidth="1.3" opacity="0.85" fill="none">
        <path d="M4 282 L170 78 M4 282 L312 28 M40 300 L170 120" />
        <path d="M170 78 L312 28 M312 28 L470 104 M312 60 L470 130 M470 104 L574 282" />
        <path d="M150 330 L170 90 M196 336 L170 90 M282 336 L312 40 M344 336 L312 40 M450 312 L470 110 M500 306 L470 110" />
      </g>

      {/* jibs */}
      <path d="M6 281 L166 94 Q150 220 104 318 Z" fill="url(#gl-sail-hi)" />
      <path d="M44 299 L166 140 Q156 250 128 324 Z" fill="url(#gl-sail)" />

      {/* foremast */}
      <rect x="166" y="70" width="6" height="268" fill="#150d12" />
      <g fill="url(#gl-sail-hi)">
        <path d="M118 112 L222 112 Q228 142 226 172 L114 172 Q110 142 118 112 Z" />
        <path d="M108 182 L232 182 Q242 218 238 254 L102 254 Q98 218 108 182 Z" />
        <path d="M100 264 L240 264 Q250 292 244 318 L96 318 Q92 292 100 264 Z" />
      </g>
      <g stroke="#150d12" strokeWidth="5" strokeLinecap="round">
        <path d="M112 111 L228 111 M102 181 L238 181 M94 263 L246 263" />
      </g>

      {/* mainmast */}
      <rect x="309" y="22" width="7" height="316" fill="#150d12" />
      <g fill="url(#gl-sail)">
        <path d="M262 64 L362 64 Q368 96 366 128 L258 128 Q254 96 262 64 Z" />
        <path d="M248 140 L378 140 Q390 182 384 224 L242 224 Q236 182 248 140 Z" />
        <path d="M236 236 L390 236 Q402 276 394 316 L230 316 Q224 276 236 236 Z" />
      </g>
      <g stroke="#150d12" strokeWidth="5" strokeLinecap="round">
        <path d="M256 63 L368 63 M240 139 L386 139 M228 235 L398 235" />
      </g>
      {/* pennant */}
      <path d="M316 22 Q340 16 366 24 Q342 28 316 34 Z" fill="#8a1f1a">
        <animate attributeName="d" dur="2.4s" repeatCount="indefinite" values="M316 22 Q340 16 366 24 Q342 28 316 34 Z;M316 22 Q342 28 368 20 Q340 32 316 34 Z;M316 22 Q340 16 366 24 Q342 28 316 34 Z" />
      </path>

      {/* mizzen + spanker */}
      <rect x="467" y="100" width="6" height="214" fill="#150d12" />
      <path d="M430 124 L512 124 Q518 150 514 178 L426 178 Q422 150 430 124 Z" fill="url(#gl-sail)" />
      <path d="M474 188 L560 168 L584 288 L474 292 Z" fill="url(#gl-sail)" />
      <g stroke="#150d12" strokeWidth="4.5" strokeLinecap="round">
        <path d="M424 123 L518 123 M472 188 L564 166 M472 292 L590 286" />
      </g>

      {/* bowsprit */}
      <path d="M104 330 L2 280" stroke="#150d12" strokeWidth="7" strokeLinecap="round" />

      {/* hull */}
      <path
        d="M96 328 L150 322 L160 336 L440 336 L450 312 L520 306 L528 288 L572 284 L566 312 C560 360 540 400 500 420 C400 444 200 442 120 410 C100 390 92 360 96 328 Z"
        fill="url(#gl-hull)"
      />
      {/* sun-side rim light along the hull and sails */}
      <path d="M96 328 C92 360 100 390 120 410" stroke="#ffcf85" strokeWidth="2.2" fill="none" opacity="0.8" />
      <path d="M96 328 L150 322 L160 336 L440 336" stroke="url(#gl-rim)" strokeWidth="2" fill="none" />
      <g stroke="#ffc979" strokeWidth="1.6" fill="none" opacity="0.7">
        <path d="M118 112 Q110 142 114 172 M108 182 Q98 218 102 254 M100 264 Q92 292 96 318" />
        <path d="M262 64 Q254 96 258 128 M248 140 Q236 182 242 224 M236 236 Q224 276 230 316" />
        <path d="M6 281 L166 94" />
      </g>
      {/* wales */}
      <path d="M104 362 C200 372 420 372 556 344" stroke="#3a2530" strokeWidth="3" fill="none" />
      <path d="M112 388 C220 400 420 398 540 376" stroke="#2c1c24" strokeWidth="2.5" fill="none" />
      {/* gun ports, lit from inside */}
      <g fill="#ffb45c" opacity="0.4">
        {[176, 214, 252, 290, 328, 366, 404, 442].map((x) => (
          <rect key={x} x={x} y={368 + (x - 176) * -0.02} width="12" height="8" rx="1.5" />
        ))}
      </g>
      {/* stern lanterns and windows */}
      <g fill="#ffcf7a" opacity="0.85">
        <rect x="528" y="300" width="7" height="9" rx="1" />
        <rect x="540" y="299" width="7" height="9" rx="1" />
        <rect x="552" y="298" width="7" height="9" rx="1" />
      </g>
      <circle cx="574" cy="276" r="18" fill="url(#gl-lamp)">
        <animate attributeName="r" dur="3.2s" repeatCount="indefinite" values="16;19;15;18;16" />
      </circle>
      <circle cx="574" cy="276" r="3" fill="#fff3cf" />
    </svg>
  );
}
