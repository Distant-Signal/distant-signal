import { Stack, Text } from '@mantine/core';
import { formatTime } from '@/lib/dateFormat';
import type { BoardGaps } from '@/lib/departurePicker';

/** Neutral notes above a live departure list for the gaps the api labels:
 * the board was fetched short, or refreshing it has been failing. Each shows
 * only when its data is present, so a normal board shows nothing. Plain
 * dimmed text (the words carry the meaning, not a colour), in a status
 * region so a screen reader hears it without being interrupted. */
export function BoardGapNotes({ gaps }: { gaps: BoardGaps | undefined }) {
  if (!gaps || (gaps.truncatedTo === undefined && gaps.failingSince === undefined)) return null;
  return (
    <Stack gap={4} role="status" data-board-gap-notes>
      {gaps.truncatedTo !== undefined && (
        <Text size="sm" c="dimmed" data-board-truncated-note>
          This list may be incomplete. We could only load the first {gaps.truncatedTo} trains.
        </Text>
      )}
      {gaps.failingSince !== undefined && (
        <Text size="sm" c="dimmed" data-board-failing-note>
          We couldn&apos;t refresh this board since {formatTime(gaps.failingSince)}.
          {gaps.polledAt !== undefined ? ` Showing the last update from ${formatTime(gaps.polledAt)}.` : ''}
        </Text>
      )}
    </Stack>
  );
}
