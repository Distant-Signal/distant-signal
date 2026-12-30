'use client';

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import {
  Badge,
  Box,
  Button,
  CloseButton,
  Drawer,
  Group,
  Loader,
  MantineThemeProvider,
  Popover,
  PopoverDropdown,
  PopoverTarget,
  Stack,
  Text,
  TextInput,
  Title,
  UnstyledButton,
  VisuallyHidden,
  useMantineTheme,
} from '@mantine/core';
import { useDisclosure, useMediaQuery, useReducedMotion } from '@mantine/hooks';
import { tokens } from '@/lib/theme';

/** Feather `search`, 16px, decorative. */
export function SearchIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <circle cx="11" cy="11" r="8" />
      <line x1="21" y1="21" x2="16.65" y2="16.65" />
    </svg>
  );
}

/** Feather `sliders`, 16px, decorative. */
function FiltersIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <line x1="4" y1="21" x2="4" y2="14" />
      <line x1="4" y1="10" x2="4" y2="3" />
      <line x1="12" y1="21" x2="12" y2="12" />
      <line x1="12" y1="8" x2="12" y2="3" />
      <line x1="20" y1="21" x2="20" y2="16" />
      <line x1="20" y1="12" x2="20" y2="3" />
      <line x1="1" y1="14" x2="7" y2="14" />
      <line x1="9" y1="8" x2="15" y2="8" />
      <line x1="17" y1="16" x2="23" y2="16" />
    </svg>
  );
}

/** Mantine's own defaults for an option list or calendar don't suit one in
 * the panel. Portalled, it counts as outside the popover, so a choice from it
 * closes the panel, and it is outside the sheet's focus trap. Hidden once its
 * field is out of sight (`hideDetached`), it vanished as people scrolled to
 * its end, where it is taller than the panel: a small phone with large text.
 * `Combobox` has its own default for `withinPortal`, so both are named. */
const LISTS_IN_PANEL = { defaultProps: { withinPortal: false, hideDetached: false } };
const PANEL_THEME = { components: { Combobox: LISTS_IN_PANEL, Popover: LISTS_IN_PANEL } };

/** What a list holds, singular and plural: `{ one: 'line', other: 'lines' }`. */
export interface ListNoun {
  one: string;
  other: string;
}

/** "1 line", "12 lines". */
export function countLabel(count: number, noun: ListNoun): string {
  return `${count} ${count === 1 ? noun.one : noun.other}`;
}

/** The search and filters bar for a list page (docs/style-guide.md, "List
 * search and filters"): one row holding a search box and a "Filters"
 * button with a count of active filters. The filters themselves
 * (`children`) live behind the button, in a popover from `sm` up and a
 * bottom sheet below it or in a short window, so the bar costs one input's height instead of a
 * whole block of controls.
 *
 * Variants, by what is passed:
 * - `searchLabel` (with `query`/`onQueryChange`): the built-in search box.
 *   `search` replaces it with another control (the /trains Station field).
 *   Neither gives a filters-only bar.
 * - `children`: the panel's fields. None gives a search-only bar. Their
 *   option lists and calendars open inside the panel (`PANEL_THEME`).
 * - `trailing`: inline content after the button (IssueList's tabs).
 * - `sticky` (default): sticks to the top of the page at every width.
 *   It bleeds over the page's `lg` side padding so the stuck rule spans
 *   edge to edge, so its container must have `p="lg"` side padding (every
 *   top-level page does). Off for a bar inside a section (IssueList).
 *
 * Deliberately not hide-on-scroll: the bar is already small, and a bar that
 * slides away while the visitor scrolls (or while the phone keyboard
 * resizes the viewport) is the jumpy behaviour this replaces.
 *
 * Transparent until it is actually stuck, so it never paints a solid box
 * over the page's top-of-page colour wash (`body` in app/globals.css);
 * once stuck it gets the body colour and a bottom rule, so rows scrolling
 * under it don't show through. */
export function ListFilterBar({
  searchLabel,
  query = '',
  onQueryChange,
  maxQueryLength,
  search,
  noun,
  matchCount,
  pending = false,
  activeCount = 0,
  onClearFilters,
  sticky = true,
  trailing,
  panelWidth = 340,
  scrollablePanel = false,
  children,
}: {
  /** The search box's label and placeholder ("Find a line"). */
  searchLabel?: string | undefined;
  query?: string | undefined;
  onQueryChange?: ((next: string) => void) | undefined;
  /** The longest search the api takes, in characters. */
  maxQueryLength?: number | undefined;
  /** A control for the main slot instead of the built-in search box. */
  search?: ReactNode;
  noun: ListNoun;
  /** Rows left after every filter and the search, or `null` while it isn't
   * known (a server-backed list before its first answer). */
  matchCount: number | null;
  /** A server-backed list is fetching the rows for the current filters. */
  pending?: boolean | undefined;
  /** How many filter values are set inside the panel (not the search). */
  activeCount?: number | undefined;
  /** Resets the panel's filters, leaving the search alone. */
  onClearFilters?: (() => void) | undefined;
  sticky?: boolean | undefined;
  trailing?: ReactNode;
  /** The popover's width from `sm` up, in px. */
  panelWidth?: number | undefined;
  /** A panel taller than some screens: the popover is capped to the room
   * below (or above) the button and scrolls inside. */
  scrollablePanel?: boolean | undefined;
  children?: ReactNode;
}) {
  const theme = useMantineTheme();
  // Read on the browser's first render, not in an effect after it: a press
  // while the page hydrates would open the popover, then the sheet over it.
  // Only the open panel's container depends on this, and the panel starts
  // closed, so the server's markup still matches.
  //
  // A short window gets the sheet too: a phone on its side, or a laptop
  // zoomed in, has no room for a popover under the button.
  const asSheet = useMediaQuery(
    `(max-width: calc(${theme.breakpoints.sm} - 0.0625em)), (max-height: 30em)`,
    undefined,
    { getInitialValueInEffect: false },
  );
  const reduceMotion = useReducedMotion();
  const [opened, { toggle, close }] = useDisclosure(false);
  const panelId = useId();
  const titleId = useId();
  const countId = useId();
  const hasPanel = children !== undefined && children !== null && children !== false;
  const triggerRef = useRef<HTMLButtonElement>(null);
  // Closing from inside the panel (Escape, the "Show N" button) puts focus
  // back on the Filters button itself. Mantine's own focus return refocuses
  // whatever was active when the panel opened, and only if focus has not
  // moved in the 10ms after it closed; when that was not the button (the
  // panel's first focus can land before it records one) the focus the closing
  // panel held fell to the page (keyboard-focus.spec.ts, `/trains` filters,
  // first attempt only; DS-635). Our focus goes first, so Mantine's check
  // sees that focus has moved and leaves it be. A click outside the
  // popover does not come through here: it keeps the focus the click gave.
  // The sheet covers the page, so every way of closing it does.
  function closeAndReturnFocus() {
    close();
    window.setTimeout(() => triggerRef.current?.focus({ preventScroll: true }), 0);
  }

  const sentinelRef = useRef<HTMLDivElement>(null);
  const [stuck, setStuck] = useState(false);
  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!sticky || !sentinel || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry) setStuck(!entry.isIntersecting && entry.boundingClientRect.top < 0);
    });
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [sticky]);

  const transitionProps = reduceMotion ? { duration: 0 } : {};

  const panel = (
    <Stack gap="md">
      <MantineThemeProvider theme={PANEL_THEME}>{children}</MantineThemeProvider>
      {matchCount === 0 && (
        <Text size="sm" c="dimmed">
          No {noun.other} match these filters.
        </Text>
      )}
      {/* Stays in view while the fields scroll behind it. No message goes in
          it: growing as a filter is chosen, it would cover that filter. */}
      <div className="listFilterFoot">
        <Group justify="space-between" align="center" gap="xs">
          {activeCount > 0 && onClearFilters ? (
            <UnstyledButton onClick={onClearFilters} className="textButton">
              Clear filters
            </UnstyledButton>
          ) : (
            <span />
          )}
          <Button onClick={closeAndReturnFocus} size="sm">
            {matchCount === 0
              ? 'Close'
              : matchCount === null
                ? `Show ${noun.other}`
                : `Show ${countLabel(matchCount, noun)}`}
          </Button>
        </Group>
      </div>
    </Stack>
  );

  const button = (
    <Button
      variant="default"
      leftSection={<FiltersIcon />}
      rightSection={
        activeCount > 0 ? (
          <Badge size="sm" circle aria-hidden="true" data-testid="list-filter-count">
            {activeCount}
          </Badge>
        ) : undefined
      }
      ref={triggerRef}
      onClick={toggle}
      aria-expanded={opened}
      aria-haspopup="dialog"
      aria-controls={opened && !asSheet ? panelId : undefined}
      aria-describedby={countId}
      flex="0 0 auto"
    >
      Filters
    </Button>
  );

  const searchBox =
    search ??
    (searchLabel !== undefined ? (
      <TextInput
        aria-label={searchLabel}
        placeholder={searchLabel}
        value={query}
        maxLength={maxQueryLength}
        onChange={(event) => onQueryChange?.(event.currentTarget.value)}
        onKeyDown={(event) => {
          // Lets "Search" on a phone keyboard put the keyboard away so
          // the results are visible; there is nothing to submit.
          if (event.key === 'Enter') event.currentTarget.blur();
        }}
        enterKeyHint="search"
        autoComplete="off"
        // A server-backed list swaps the search glyph for a spinner while
        // it fetches, so the bar itself never changes size.
        leftSection={
          pending ? <Loader size={14} aria-hidden="true" data-testid="list-filter-pending" /> : <SearchIcon />
        }
        rightSection={
          query ? (
            <CloseButton size={tokens.iconButton.clear} aria-label="Clear search" onClick={() => onQueryChange?.('')} />
          ) : undefined
        }
        flex="1 1 auto"
        miw={0}
      />
    ) : null);

  return (
    <>
      {sticky && <div ref={sentinelRef} className="listFilterBarSentinel" aria-hidden="true" />}
      <Box className="listFilterBar" data-sticky={sticky || undefined} data-stuck={(sticky && stuck) || undefined}>
        <Group gap="xs" wrap={sticky ? 'nowrap' : 'wrap'} align="center">
          {searchBox}
          {hasPanel && (
            <Popover
              opened={opened && !asSheet}
              onDismiss={close}
              position="bottom-end"
              width={panelWidth}
              shadow="md"
              trapFocus
              returnFocus
              withRoles={false}
              // Escape is handled on the dropdown below instead: Mantine's own
              // handler runs in the capture phase, so the Escape that should
              // only close an open option list closed the whole panel.
              closeOnEscape={false}
              transitionProps={transitionProps}
              {...(scrollablePanel && { middlewares: { flip: true, shift: true, size: true } })}
            >
              <PopoverTarget>{button}</PopoverTarget>
              <PopoverDropdown
                id={panelId}
                role="dialog"
                aria-labelledby={titleId}
                className={scrollablePanel ? 'listFilterPanel listFilterPanelScroll' : 'listFilterPanel'}
                onKeyDown={(event) => {
                  if (event.key !== 'Escape') return;
                  // What was open in the panel has just closed itself: a
                  // combobox's list, or a calendar, which is a dialog of its
                  // own with the focus in it.
                  const from = event.target;
                  if (
                    from instanceof Element &&
                    (from.getAttribute('aria-expanded') === 'true' ||
                      from.closest('[role="dialog"]') !== event.currentTarget)
                  )
                    return;
                  closeAndReturnFocus();
                }}
              >
                <Stack gap="sm">
                  {/* The focus trap's first stop. Without it focus lands on
                      the first field, and a searchable MultiSelect opens
                      its list on focus, covering the rest of the panel. */}
                  <Title order={2} size="h5" id={titleId} tabIndex={-1} data-autofocus>
                    Filters
                  </Title>
                  {panel}
                </Stack>
              </PopoverDropdown>
            </Popover>
          )}
          {hasPanel && (
            <VisuallyHidden id={countId}>{activeCount === 0 ? 'None on' : `${activeCount} on`}</VisuallyHidden>
          )}
          {trailing}
        </Group>
      </Box>
      {hasPanel && (
        <Drawer
          opened={opened && asSheet}
          onClose={closeAndReturnFocus}
          position="bottom"
          title="Filters"
          transitionProps={transitionProps}
          classNames={{ content: 'listFilterSheet', title: 'listFilterSheetTitle', body: 'listFilterSheetBody' }}
        >
          {panel}
        </Drawer>
      )}
    </>
  );
}
