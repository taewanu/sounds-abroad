import type { Metadata, Viewport } from 'next';
import localFont from 'next/font/local';
import { Suspense } from 'react';

import { CountrySelector } from '@/components/country-selector';
import { GlobeMount } from '@/components/globe/globe-mount';
import { PhoneTuner } from '@/components/globe/phone-tuner';
import { SITE_URL } from '@/lib/site-url';

import './globals.css';

const poppins = localFont({
  src: [
    { path: './fonts/Poppins-Light.ttf', weight: '300', style: 'normal' },
    { path: './fonts/Poppins-Regular.ttf', weight: '400', style: 'normal' },
    { path: './fonts/Poppins-Medium.ttf', weight: '500', style: 'normal' },
    { path: './fonts/Poppins-SemiBold.ttf', weight: '600', style: 'normal' },
    { path: './fonts/Poppins-Bold.ttf', weight: '700', style: 'normal' },
  ],
  variable: '--font-poppins',
  display: 'swap',
});

const instrumentSerif = localFont({
  src: [
    {
      path: './fonts/InstrumentSerif-Regular.ttf',
      weight: '400',
      style: 'normal',
    },
    {
      path: './fonts/InstrumentSerif-Italic.ttf',
      weight: '400',
      style: 'italic',
    },
  ],
  variable: '--font-instrument',
  display: 'swap',
});

const jetbrainsMono = localFont({
  src: [
    {
      path: './fonts/JetBrainsMono-VariableFont_wght.ttf',
      style: 'normal',
    },
    {
      path: './fonts/JetBrainsMono-Italic-VariableFont_wght.ttf',
      style: 'italic',
    },
  ],
  variable: '--font-jetbrains',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'Sounds Abroad — World music discovery',
  description:
    'A 3D globe-based world music discovery web app — explore trending music around the world.',
  metadataBase: new URL(SITE_URL),
  openGraph: {
    title: 'Sounds Abroad',
    description: 'Explore trending music around the world, on a 3D globe.',
    type: 'website',
  },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#050608',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${poppins.variable} ${instrumentSerif.variable} ${jetbrainsMono.variable} h-full antialiased`}
    >
      <body className="flex min-h-full flex-col bg-void">
        <GlobeMount />
        <Suspense fallback={null}>
          <CountrySelector />
        </Suspense>
        {children}
        {(process.env.VERCEL_ENV === 'preview' || process.env.NODE_ENV === 'development') && (
          <PhoneTuner revision={process.env.VERCEL_GIT_COMMIT_SHA ?? 'local'} />
        )}
      </body>
    </html>
  );
}
