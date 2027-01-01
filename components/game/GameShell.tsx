'use client';

import { useEffect, useRef, useState } from 'react';

/** Mounts the engine on a full-screen canvas. The game code is loaded only in the browser. */
export default function GameShell() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let disposed = false;
    let cleanup: (() => void) | undefined;
    (async () => {
      const { boot } = await import('@game/boot');
      if (disposed || !canvas.current) return;
      cleanup = await boot(canvas.current);
    })().catch((e) => setError(String(e?.message ?? e)));
    return () => {
      disposed = true;
      cleanup?.();
    };
  }, []);

  return (
    <div className="fixed inset-0 overflow-hidden bg-black">
      <canvas ref={canvas} className="block h-full w-full touch-none" />
      {error && <pre className="absolute inset-8 whitespace-pre-wrap text-red-400">{error}</pre>}
    </div>
  );
}
