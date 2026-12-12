import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import './globals.css';
import { IosRoot } from './ios-ui';

export const metadata: Metadata = {
  title: 'Open Source Tradebot — your bot, your AI agent',
  description: 'Set up your own trading bot with a coding agent. Monitor activity and manage it through connected ChatGPT or Claude conversations. No separate trading dashboard.',
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return <html lang="en" className="dark"><body><IosRoot>{children}</IosRoot></body></html>;
}
