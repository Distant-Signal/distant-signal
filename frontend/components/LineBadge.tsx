import { NO_TRAINS_TODAY, showsNoTrains } from '@/lib/noTrains';
import { worstStatus } from '@/lib/severity';
import type { LineStatusReport } from '@/lib/types';
import { StateBadge } from './StateBadge';
import { StatusBadge } from './StatusBadge';

/** The gray "No trains today", in place of "Good service". */
export function NoTrainsBadge() {
  return (
    <StateBadge tone="neutral" data-status-badge="">
      {NO_TRAINS_TODAY}
    </StateBadge>
  );
}

/** A line's badge: its worst status, or a gray "No trains today" in place
 * of "Good service" (`lib/noTrains.ts`). */
export function LineBadge({ report }: { report: LineStatusReport }) {
  return showsNoTrains(report) ? <NoTrainsBadge /> : <StatusBadge severity={worstStatus(report).statusSeverity} />;
}
