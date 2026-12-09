'use client';

import { App, Button } from 'konsta/react';
import type { ComponentProps, ReactNode } from 'react';

export function IosRoot({ children }: { children: ReactNode }) {
  return <App theme="ios" dark safeAreas={false} className="dark">{children}</App>;
}

export function GuideButton(props: ComponentProps<typeof Button>) {
  return <Button inline large {...props} />;
}
