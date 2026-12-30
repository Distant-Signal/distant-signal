'use client';

import type { ReactNode } from 'react';
import { MantineThemeProvider } from '@mantine/core';
import { listTheme } from '@/lib/listTheme';

const DIALOG_THEME = { components: listTheme({ hideDetached: true }) };

/** Every dialog's and drawer's contents (`lib/theme.ts` gives it to them as
 * their `scrollAreaComponent`, which wraps what they hold; the scrolling
 * stays the dialog's own). See `listTheme`. */
export function DialogLists({ children }: { children?: ReactNode }) {
  return <MantineThemeProvider theme={DIALOG_THEME}>{children}</MantineThemeProvider>;
}
