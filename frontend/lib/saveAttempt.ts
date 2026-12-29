/** One journey's save (`POST /Journeys/itinerary`), kept until it succeeds or
 * is refused: sent again with its key after a lost answer, the api returns
 * the journey the first request made. The api remembers a key for 24 hours. */
export interface SaveKey {
  key: string;
  /** A request went out whose answer never said that nothing was saved. */
  mayBeSaved: boolean;
}

export function newSaveKey(): SaveKey {
  const key =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return { key, mayBeSaved: false };
}

/** Whether a failed save's `status` says nothing was saved: the api refused
 * it. Not a 408, or a 409, which can mean the key's first request is still
 * running. */
export function savedNothing(status: number): boolean {
  return status >= 400 && status < 500 && status !== 408 && status !== 409;
}

/** What to say when a retry's answer is a journey that is no longer there. */
export const DELETED_SINCE = 'It was saved earlier, and that journey has been deleted since.';

/** Whether a saved journey is gone. Worth asking only after a retry: the api
 * answers one with what it said the first time, even if the journey has been
 * deleted since. A lookup that fails says nothing. */
export async function journeyIsGone(journeyPublicId: string): Promise<boolean> {
  try {
    return (await fetch(`/api/Journeys/${journeyPublicId}`)).status === 404;
  } catch {
    return false;
  }
}
