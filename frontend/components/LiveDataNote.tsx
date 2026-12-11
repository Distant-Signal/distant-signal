import { Text } from '@mantine/core';
import { formatTime } from '@/lib/dateFormat';
import type { LiveDataNoteInfo } from '@/lib/liveDataNote';

/** A muted note above a board when the live times have stopped arriving, so a
 * list of timetable rows is not mistaken for quiet trains. Shows only with a
 * note (the api said `liveDataAvailable: false`), in a status region so a
 * screen reader hears it without being interrupted. */
export function LiveDataNote({ note }: { note: LiveDataNoteInfo | null | undefined }) {
  if (!note) return null;
  return (
    <div role="status" data-live-data-note>
      <Text size="sm" c="dimmed">
        Live times are unavailable right now. Showing the timetable.
        {note.asOf !== undefined ? ` Last live update ${formatTime(note.asOf)}.` : ''}
      </Text>
    </div>
  );
}
