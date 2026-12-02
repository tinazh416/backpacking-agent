import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { Fraunces, Inter } from 'next/font/google';
import './globals.css';

// Headings and body, exposed as CSS variables so globals.css names them once.
const fraunces = Fraunces({ subsets: ['latin'], variable: '--font-fraunces', display: 'swap' });
const inter = Inter({ subsets: ['latin'], variable: '--font-inter', display: 'swap' });

export const metadata: Metadata = {
  title: 'Backpacking agent',
  description: 'Plan what to pack for a long stay out of one bag.',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${fraunces.variable} ${inter.variable}`}>
      <body>
        <header className="site">
          <div className="site-inner">
            <a href="/" className="brand">
              {/* Inline, not an <img>: the first image on a page is the snow scene. */}
              <svg viewBox="0 0 32 32" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinejoin="round" strokeLinecap="round">
                <path d="M3 26 L12 9 L17 17 L21 12 L29 26 Z" />
                <path d="M9.5 14 L12 16 L14.5 13.5" />
              </svg>
              Backpacking agent
            </a>
            <nav className="site-nav" aria-label="Main">
              <a href="/#trips">All trips</a>
              <a href="/#new" className="primary">Plan a trip</a>
            </nav>
          </div>
        </header>
        <main>{children}</main>
      </body>
    </html>
  );
}
