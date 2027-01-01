import type { Metadata, Viewport } from 'next';
import { connection } from 'next/server';
import { chart, display, hand, label, ui } from './fonts';
import './globals.css';

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3300'),
  title: { default: 'Pirates: The Drowned Crown', template: '%s · Pirates' },
  description: 'Sail, fight and dig for treasure across eight islands. A 3D pirate adventure that runs in your browser, on phone or laptop.',
  applicationName: 'Pirates',
  appleWebApp: { capable: true, title: 'Pirates', statusBarStyle: 'black-translucent' },
  formatDetection: { telephone: false },
  openGraph: {
    type: 'website',
    siteName: 'Pirates: The Drowned Crown',
    title: 'Pirates: The Drowned Crown',
    description: 'Sail the Gilded Reach, break the Iron Armada and dig up the greatest treasure of all. Free in your browser.',
  },
  twitter: { card: 'summary_large_image' },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  viewportFit: 'cover',
  themeColor: '#07090c',
  colorScheme: 'dark',
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // The CSP in proxy.ts uses a per-request nonce, so every page must render per request.
  await connection();
  return (
    <html lang="en" className={`${display.variable} ${label.variable} ${ui.variable} ${chart.variable} ${hand.variable}`}>
      <body>{children}</body>
    </html>
  );
}
