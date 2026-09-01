import type { Metadata } from 'next';
import { Geist, Geist_Mono } from 'next/font/google';
import './globals.css';

const geistSans = Geist({
  variable: '--font-geist-sans',
  subsets: ['latin'],
});

const geistMono = Geist_Mono({
  variable: '--font-geist-mono',
  subsets: ['latin'],
});

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3000'),
  title: 'Analysis Dictionary',
  description: 'Explore tables, relationships, fields, measures, and processing metadata across Analysis Services models.',
  openGraph: {
    title: 'Analysis Dictionary',
    description: 'Explore tables, relationships, and model metadata.',
    images: [{ url: '/og.png', width: 1536, height: 1024, alt: 'Analysis Dictionary relationship graph' }],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Analysis Dictionary',
    description: 'Explore tables, relationships, and model metadata.',
    images: ['/og.png'],
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body
        className={`${geistSans.variable} ${geistMono.variable} antialiased`}
      >
        {children}
      </body>
    </html>
  );
}
