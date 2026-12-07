'use client';

import { App, Button, List, ListItem } from 'konsta/react';
import type { ComponentProps, ReactNode } from 'react';

export function IosRoot({ children }: { children: ReactNode }) {
  return <App theme="ios" dark safeAreas={false} className="dark">{children}</App>;
}

export function GuideButton(props: ComponentProps<typeof Button>) {
  return <Button inline large rounded colors={{ tonalTextIos: 'text-[#71b4ff]' }} {...props} />;
}

export function GuideNavigation() {
  return <List strong inset={false} className="m-0" dividers={false}>
    <ListItem href="#start" title="Get started" />
    <ListItem href="#hosting" title="Your hosting" />
    <ListItem href="#strategies" title="Strategies & alerts" />
    <ListItem href="#responsibility" title="Your responsibility" />
    <ListItem href="#questions" title="Common questions" />
  </List>;
}
