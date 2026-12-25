import type { ReactNode } from 'react';
import { Stack, type StackProps } from '@mantine/core';
import classes from './PageColumn.module.css';

/** The narrow pages' widths in px, side padding included
 * (docs/style-guide.md, "Page widths"). The dashboards, lists and detail
 * pages use the whole page container instead and need none of these.
 *
 * - `form`: forms, settings and short lists.
 * - `reading`: pages of prose, about 70 characters a line.
 * - `reference`: prose with tables or code, which take the extra room; the
 *   text in it keeps the reading width. */
export const PAGE_WIDTHS = { form: 640, reading: 600, reference: 760 } as const;

/** `lg`, the side padding of every page. */
const SIDE_PADDING = 20;

/** The width of the fields on a `form` page, for a form with no padding of
 * its own on a full-width page, so a field is as wide on either. */
export const FORM_CONTENT_WIDTH = PAGE_WIDTHS.form - 2 * SIDE_PADDING;

export type PageWidth = keyof typeof PAGE_WIDTHS;

/** A narrow page: the page's padding and one of the named widths. Always
 * against the left edge of the page container, under the logo and level
 * with every full-width page's heading, never centred. */
export function PageColumn({
  width,
  gap = 'md',
  children,
}: {
  width: PageWidth;
  gap?: StackProps['gap'];
  children: ReactNode;
}) {
  return (
    <Stack
      p="lg"
      gap={gap}
      maw={PAGE_WIDTHS[width]}
      data-page-width={width}
      className={width === 'reference' ? classes.reference : undefined}
    >
      {children}
    </Stack>
  );
}
