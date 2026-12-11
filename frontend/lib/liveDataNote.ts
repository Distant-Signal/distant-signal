/** What the api's board says about its live times: `liveDataAvailable` is
 * `false` when the live feed has gone quiet, and `liveDataAsOf` is the time of
 * the newest live update. An older api sends neither, which reads as
 * available. */
export interface LiveDataFields {
  liveDataAvailable?: boolean | undefined;
  liveDataAsOf?: string | null | undefined;
}

/** The note to show above a board whose live times are unavailable, or `null`
 * when they are available (or the api does not say). `asOf` is the last live
 * update, when the api gave one. */
export interface LiveDataNoteInfo {
  asOf: string | undefined;
}

export function liveDataNote(board: LiveDataFields | null | undefined): LiveDataNoteInfo | null {
  if (board?.liveDataAvailable !== false) return null;
  const asOf = typeof board.liveDataAsOf === 'string' && board.liveDataAsOf !== '' ? board.liveDataAsOf : undefined;
  return { asOf };
}
