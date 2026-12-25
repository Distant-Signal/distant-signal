import type { ReactNode } from 'react';
import { Box, Group, Stack, Text, type MantineSize } from '@mantine/core';

export interface StatusRowProps {
  /** The row's heading. A plain string (or number) is wrapped in a `Text`
   * that carries this component's own `fw={500}` — `fw={500}` matches every one of this row's current
   * plain-string title call sites (`HomeJourneyRow`, `HomeTrainRow`,
   * `SharedCustomLineSummaryRow`, `SharedTrainRow`,
   * `TrackedTrainListRow`'s inner row), NOT `LineStatusCard.tsx`'s own
   * `fw={600}` — that card isn't built on `StatusRow`, so there's no live caller
   * that wants 600 here. Pass
   * a pre-built node instead (e.g. a `Link`-wrapped `Text`, as
   * `SharedCustomLineRow` needs) when the title itself has to be
   * interactive or otherwise isn't a bare string; in that case this
   * component only supplies the shrinkable, `minWidth: 0` container
   * around it, and the caller is responsible for its own weight and for
   * letting a long word break (`ds-break-anywhere`; both current composite-title call sites use `fw={500}` too, so the
   * row title's weight reads the same regardless of which path a given
   * row takes). */
  title: ReactNode;
  /** Optional second line under the title (e.g. "Shared by ..."). When
   * given, title+subtitle are stacked with `gap={4}`, matching every one
   * of this row's current call sites. */
  subtitle?: ReactNode;
  /** The status badge / action button(s) at the row's end. Nullish or
   * `false` (e.g. `canRemove && <Button .../>`) renders nothing — no
   * empty shrink-guard wrapper is emitted. It gets `flexShrink: 0` so a
   * long title can never squeeze it to nothing or off-screen (WCAG 2.5.3),
   * and drops under the title when the row has no room for both. */
  trailing?: ReactNode;
  /** Passed straight through to the outer `Group`'s `align`. Defaults to
   * `"center"`. A row whose title stacks a subtitle (or other multi-line
   * content) under it, and wants the trailing content pinned to the
   * title's line rather than the block's vertical middle, should pass
   * `"flex-start"` explicitly — same choice `SharedCustomLineRow`/
   * the Journeys page's rows already made by hand before this component
   * existed. */
  align?: 'center' | 'flex-start' | 'flex-end' | 'stretch';
  /** Gap between the title/subtitle block and the trailing content.
   * Defaults to `"xs"`, matching `LineStatusCard`. */
  gap?: MantineSize;
  /** `false` keeps the trailing content beside the title at every width.
   * Only for something as small as an icon button, which leaves the title
   * its room: a badge or a labelled button needs the default. */
  wrap?: boolean;
  /** The least room the title has beside the trailing content before that
   * goes under it. The default is about 24 characters, so "KGX to EDB,
   * 5 Jan 2099" keeps one line; a list of short names can ask for less. */
  titleWidth?: `${number}rem`;
  /** A hook for tests, on the outer `Group`. */
  'data-testid'?: string;
}

/** A "title (+ optional subtitle) plus trailing status/action content" row
 * — the shrink-guard convention `LineStatusCard.tsx` and `IssueList.tsx`
 * already established by hand, factored out once so it can't be
 * re-broken at a new call site.
 *
 * The bug this fixes (WCAG 2.5.3 for the button case): a `Group
 * wrap="nowrap"` row pairing a title with a badge/button, where neither
 * side has an explicit sizing rule, lets a long title squeeze the
 * trailing element down to nothing or off-screen instead of the title
 * itself truncating. Flexbox's default `min-width: auto` on a flex item
 * is the actual mechanism: without `minWidth: 0` on the title, the
 * *title* refuses to shrink below its content size first, so the
 * trailing element pays for that with the row's own leftover space
 * (which can go negative). This component fixes both ends at once: the
 * title gets `minWidth: 0` (so it's the one that gives), and the
 * trailing content gets `flexShrink: 0` (so it never gives).
 *
 * That alone left the title whatever the badges didn't take, which on a
 * phone was a letter or two. So the title also asks for `titleWidth`: a
 * row that can't give it that much beside the trailing content wraps, and
 * the trailing content goes under the title, which then has the full
 * width. In a row narrower than that itself the title still shrinks. The
 * title is never clamped: its end is often the date, which tells two rows
 * apart.
 *
 * `data-status-row`/`data-wrap` mirror `LineStatusCard`'s own convention of
 * exposing `wrap` as a plain DOM attribute (Mantine only ever turns it into
 * the `--group-wrap` CSS var) so a render test can assert on it directly
 * without reading computed styles.
 */
export function StatusRow({
  title,
  subtitle,
  trailing,
  align = 'center',
  gap = 'xs',
  wrap = true,
  titleWidth = '12rem',
  'data-testid': dataTestId,
}: StatusRowProps) {
  const titleNode =
    typeof title === 'string' || typeof title === 'number' ? (
      <Text fw={500} className="ds-break-anywhere" data-status-row-title>
        {title}
      </Text>
    ) : (
      title
    );

  return (
    <Group
      justify="space-between"
      wrap={wrap ? 'wrap' : 'nowrap'}
      align={align}
      gap={gap}
      className="statusRow"
      data-status-row
      data-wrap={wrap ? 'wrap' : 'nowrap'}
      data-testid={dataTestId}
    >
      <Box miw={0} flex={wrap ? `1 1 ${titleWidth}` : '1 1 auto'}>
        {subtitle ? (
          <Stack gap={4}>
            {titleNode}
            {subtitle}
          </Stack>
        ) : (
          titleNode
        )}
      </Box>
      {trailing != null && trailing !== false && (
        <Box flex="none" maw="100%" data-status-row-trailing>
          {trailing}
        </Box>
      )}
    </Group>
  );
}
