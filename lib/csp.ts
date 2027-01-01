/**
 * The content security policy: only our own scripts run (each page gets a one-time nonce), and the page only talks to
 * this site and the Supabase project. Built for proxy.ts.
 */
export function csp(o: { nonce: string; dev: boolean; https: boolean; supabaseUrl?: string }) {
  const supabase = o.supabaseUrl ? ` ${o.supabaseUrl} ${o.supabaseUrl.replace(/^http/, 'ws')}` : '';
  return [
    `default-src 'self'`,
    // 'strict-dynamic': scripts our nonce'd scripts load may run (Next's chunks, the game bundle, Vercel Analytics).
    // 'wasm-unsafe-eval': Rapier physics and the mesh/texture decoders are WebAssembly. React needs eval in development only.
    `script-src 'self' 'nonce-${o.nonce}' 'strict-dynamic' 'wasm-unsafe-eval'${o.dev ? " 'unsafe-eval'" : ''}`,
    // React and the motion library set inline style attributes.
    `style-src 'self' 'unsafe-inline'`,
    // blob:/data: for textures made in code and decoded images. Google profile pictures for signed-in players.
    `img-src 'self' blob: data: https://lh3.googleusercontent.com`,
    `font-src 'self' data:`,
    `media-src 'self' blob: data:`,
    // Supabase over https and its realtime websocket; blob:/data: for assets the game builds itself. Dev adds Next's HMR socket.
    `connect-src 'self' blob: data:${supabase}${o.dev ? ' ws: http://localhost:*' : ''}`,
    // The game may run work (decoders, physics) in workers made from blobs.
    `worker-src 'self' blob:`,
    `manifest-src 'self'`,
    `object-src 'none'`,
    `base-uri 'none'`,
    // Sign-in forms and redirects: Supabase Auth and Google.
    `form-action 'self'${o.supabaseUrl ? ` ${o.supabaseUrl}` : ''} https://accounts.google.com`,
    `frame-src 'none'`,
    `frame-ancestors 'none'`,
    ...(o.https ? ['upgrade-insecure-requests'] : []),
  ].join('; ');
}
