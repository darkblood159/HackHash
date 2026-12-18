// src/app/layout.tsx
import type { Metadata } from 'next';
import { Inter, Space_Grotesk, JetBrains_Mono } from 'next/font/google';
import './globals.css';
import { Providers } from '@/components/Providers';
import { Navbar } from '@/components/Navbar';
import { Footer } from '@/components/Footer';
import { getSiteUrl } from '@/lib/siteUrl';
import { ROBOTS_INDEX } from '@/lib/seo';

const inter = Inter({ subsets: ['latin'], variable: '--font-inter', display: 'swap' });
const spaceGrotesk = Space_Grotesk({ subsets: ['latin'], variable: '--font-space-grotesk', display: 'swap' });
const jetbrainsMono = JetBrains_Mono({ subsets: ['latin'], variable: '--font-jetbrains-mono', display: 'swap' });

// Resolved per request, not at build: the site address (NEXTAUTH_URL) is a runtime setting, and the image
// is built without it (see siteUrl.ts).
// Pages that are prerendered at build must set their own `robots` (the private ones do, in their layouts).
export async function generateMetadata(): Promise<Metadata> {
  const base = getSiteUrl();
  const title = 'HackHash — Community ROM Hack Database';
  const description =
    'A community-verified DAT database for ROM hacks, translations, and homebrew preservation. Hashing happens entirely in your browser; ROM files are never uploaded.';
  return {
    metadataBase: new URL(base),
    title: { default: title, template: '%s · HackHash' },
    description,
    applicationName: 'HackHash',
    robots: ROBOTS_INDEX,
    // No canonical / og:url here on purpose: a root-level canonical would tell search engines every page is a
    // copy of the home page. Each indexable page sets its own.
    openGraph: { type: 'website', siteName: 'HackHash', title, description, locale: 'en_US' },
    twitter: { card: 'summary_large_image', title, description },
  };
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${inter.variable} ${spaceGrotesk.variable} ${jetbrainsMono.variable}`}>
      <body className="min-h-screen flex flex-col bg-grid">
        <Providers>
          <Navbar />
          <main className="flex-1">{children}</main>
          <Footer />
        </Providers>
      </body>
    </html>
  );
}
