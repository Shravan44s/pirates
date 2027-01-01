import type { Metadata, Viewport } from 'next';
import { connection } from 'next/server';
import './globals.css';

export const metadata: Metadata = {
  title: 'Pirates: The Drowned Crown',
  description: 'Sail, fight and dig for treasure across seven islands. A 3D pirate adventure in your browser.',
  applicationName: 'Pirates',
  appleWebApp: { capable: true, title: 'Pirates', statusBarStyle: 'black-translucent' },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  viewportFit: 'cover',
  themeColor: '#0c0f14',
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // The CSP in proxy.ts uses a per-request nonce, so every page must render per request.
  await connection();
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
