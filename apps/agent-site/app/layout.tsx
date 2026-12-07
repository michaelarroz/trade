import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import './globals.css';
import { IosRoot } from './ios-ui';

export const metadata: Metadata = {
  title: 'Open Source Tradebot — your own trading automation',
  description: 'Independent open-source software, setup instructions and verified downloads for your own trading automation.',
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return <html lang="en" className="dark"><body><IosRoot>{children}</IosRoot></body></html>;
}
