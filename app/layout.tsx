import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import './globals.css';

export const metadata: Metadata = {
  title: 'Backpacking agent',
  description: 'Plan what to pack for a long stay out of one bag.',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <header className="site">
          <a href="/">Backpacking agent</a>
        </header>
        <main>{children}</main>
      </body>
    </html>
  );
}
