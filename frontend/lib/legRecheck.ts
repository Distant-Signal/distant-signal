import { isUntrackedLeg } from './untrackedLeg';
import type { JourneyLegDetail } from './types';

/** The leg "Re-check the rest of your journey" looks from: the first leg after
 * the one just changed that has a train (a walk or a Tube ride in between is
 * not planned from). `null` when the changed leg was the last with a train,
 * so there is nothing to re-check. */
export function recheckFromLeg(later: readonly JourneyLegDetail[]): JourneyLegDetail | null {
  return later.find((leg) => !isUntrackedLeg(leg)) ?? null;
}

function minutes(count: number): string {
  return `${count} ${count === 1 ? 'minute' : 'minutes'}`;
}

/** How the change onto the next leg stands now, in the api's own words
 * (`LegConnection`, read after the change: its gap, the time the change
 * needs and its state, from the api's journey feasibility check); nothing is
 * judged here. `warn` is set when the change is short or already lost. `null`
 * when the api has no connection for it. */
export function recheckNote(next: JourneyLegDetail | undefined): { text: string; warn: boolean } | null {
  const connection = next?.connection;
  if (!connection) return null;
  const { gapMinutes, minimumChangeMinutes, state } = connection;
  if (state === 'missed' || state === 'tight') {
    if (gapMinutes !== null && gapMinutes < 0) {
      return { text: 'This train gets you there after your next one leaves.', warn: true };
    }
    if (gapMinutes !== null && minimumChangeMinutes !== null) {
      return {
        text: `You'd have ${minutes(gapMinutes)} to change, and the change needs ${minutes(minimumChangeMinutes)}.`,
        warn: true,
      };
    }
    return { text: 'You may not make your next train from this one.', warn: true };
  }
  if (state === 'atRisk') {
    return {
      text:
        gapMinutes === null
          ? 'The change to your next train is close.'
          : `Only ${minutes(gapMinutes)} to change to your next train.`,
      warn: true,
    };
  }
  return { text: 'The change to your next train still looks fine.', warn: false };
}
