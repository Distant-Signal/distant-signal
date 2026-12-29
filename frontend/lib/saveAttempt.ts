/** One save's `Idempotency-Key`, kept until it succeeds or is refused: sent
 * again with its key after a lost answer, the api gives the first request's
 * answer and makes nothing more, or saves it again when what it made has been
 * deleted since. The api remembers a key for 24 hours. */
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
 * it. Not a 408, or a 409, which can be about what an earlier request did. */
export function savedNothing(status: number): boolean {
  return status >= 400 && status < 500 && status !== 408 && status !== 409;
}

/** A save that may be sent again: what it sent, and its key. */
interface SentSave extends SaveKey {
  path: string;
  body: string;
  about: string;
}

/** Where a component keeps its last save (a ref). */
export interface LastSave {
  current: SentSave | null;
}

/** Posts a save with an `Idempotency-Key`. The same one sent again after a
 * lost answer or a 5xx keeps its key; once refused, or with anything changed,
 * it has a new one. The caller sets `last.current` to `null` when it has read
 * a successful answer, as one cut off half-way is lost too. A request that
 * only points at what it saves (a journey's id, say) needs `about`: that
 * thing as it is now, which the api answering for an earlier try would miss. */
export async function postSave(last: LastSave, path: string, request: object, about = ''): Promise<Response> {
  const body = JSON.stringify(request);
  const kept = last.current;
  const attempt =
    kept?.path === path && kept.body === body && kept.about === about ? kept : { ...newSaveKey(), path, body, about };
  last.current = attempt;
  const retried = attempt.mayBeSaved;
  // Until an answer says otherwise.
  attempt.mayBeSaved = true;
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': attempt.key },
    body,
  });
  if (!retried && savedNothing(response.status)) last.current = null;
  return response;
}
