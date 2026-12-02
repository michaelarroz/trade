import type { Metadata } from 'next';
import type { ReactNode } from 'react';

export const metadata: Metadata = {
  title: 'Universal Trade Agent — machine-readable setup resources',
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return <html lang="en"><body style={{ margin: 0, background: '#fff' }}>{children}</body></html>;
}
