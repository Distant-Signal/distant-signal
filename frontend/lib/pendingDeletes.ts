/**
 * Deletes that wait a few seconds so they can be undone.
 *
 * Confirming a delete of a journey or a tracked train hides the row at once
 * and schedules the real `DELETE` for `DELETE_UNDO_WINDOW_MS` later. Undo
 * cancels it. A deadline, or a page being hidden or closed
 * (`flushPendingDeletes`), sends it. Nothing is kept on the server while it
 * waits.
 *
 * A browser doesn't always finish the request of a page that is being left,
 * `keepalive` or not. So a delete that is being sent is also kept in this tab
 * until it is answered (`lib/storedDeletes.ts`), and the next page sends it
 * again (`resendStoredDeletes`), hiding its row meanwhile. Where storage is
 * blocked, a delete can still be lost that way.
 *
 * Module state, not component state, so a pending delete survives the
 * in-app navigation that follows deleting from a detail page (the toast
 * host lives in the root layout). `useSyncExternalStore` readers get
 * immutable snapshots.
 */

import { describeFailure, failureFromResponse } from './failure';
import {
  deleteKey,
  forgetStoredDelete,
  hideDeletedRows,
  keepStoredDeletesOf,
  storeDelete,
  storedDeleteAnswered,
  storedDeletes,
  type DeleteKind,
} from './storedDeletes';

export { deleteKey, type DeleteKind };

/** How long Undo is offered. */
export const DELETE_UNDO_WINDOW_MS = 10_000;

/** The request each kind of delete sends, and `describeFailure`'s verb and
 * noun when it fails. */
export const DELETES: Record<DeleteKind, { url: (id: string) => string; failure: readonly [string, string] }> = {
  journey: { url: (id) => `/api/Journeys/${id}`, failure: ['delete', 'the journey'] },
  train: { url: (id) => `/api/Train/${id}`, failure: ['stop tracking', 'this train'] },
};

/** The most journeys one request may name (`DELETE /Train/{trackingId}`). */
const MAX_NAMED_JOURNEYS = 20;

/** Where a delete is sent. A train that a bigger journey uses keeps its id,
 * and is tracked again under the same one, but with a new journey of its own.
 * So the journeys are named: a request that is sent again can't stop the new
 * tracking. */
function deleteUrl({ kind, id, journeys }: Delivery): string {
  const url = DELETES[kind].url(id);
  return kind === 'train' ? `${url}?journeys=${journeys.slice(0, MAX_NAMED_JOURNEYS).join(',')}` : url;
}

export interface PendingDelete {
  key: string;
  kind: DeleteKind;
  id: string;
  /** "Journey deleted", "Stopped tracking this train". */
  message: string;
}

export interface DeleteFailure {
  key: string;
  message: string;
}

/** Something to say about a delete that went through. */
export interface DeleteNotice {
  key: string;
  message: string;
}

export interface PendingDeleteSnapshot {
  pending: readonly PendingDelete[];
  /** Keys whose row stays hidden: pending, or deleted for good. */
  hidden: ReadonlySet<string>;
  failures: readonly DeleteFailure[];
  notices: readonly DeleteNotice[];
}

interface Delivery {
  key: string;
  kind: DeleteKind;
  id: string;
  /** A train's own journeys (`ScheduleDeleteInput.journeys`). */
  journeys: readonly string[];
  /** Every key whose row goes with it: its own, and `journeys`'. */
  hides: readonly string[];
  /** Sent again for an earlier page, which may be waiting for the answer. */
  forEarlierPage: boolean;
  /** `rowsOnly`: a page made since the delete was first sent is up to date
   * once its rows are hidden or shown again, as they are by now. */
  onDeleted: ((rowsOnly: boolean) => void) | undefined;
  onRestored: (() => void) | undefined;
}

interface Entry extends PendingDelete, Delivery {
  timer: ReturnType<typeof setTimeout> | null;
  remaining: number;
  startedAt: number;
}

export interface ScheduleDeleteInput {
  kind: DeleteKind;
  id: string;
  message: string;
  /** The journeys that go with a train (its own one-leg ones). A tracked
   * train is usually listed as its journey, so their rows are hidden too. */
  journeys?: readonly string[] | undefined;
  /** After the server accepted the delete. */
  onDeleted?: () => void;
  /** After Undo, or after a failed delete put the row back. */
  onRestored?: () => void;
}

const entries = new Map<string, Entry>();
const deleted = new Set<string>();
let failures: DeleteFailure[] = [];
let notices: DeleteNotice[] = [];
/** Whose deletes these are; `null` while that isn't known. */
let account: string | null = null;
/** Sent again for the page before, so hidden by `hideDeletedRows` too. */
const resent = new Set<string>();
/** The latest request for each key that has no answer yet: only that one can
 * say it failed. */
const latest = new Map<string, object>();
/** Every request on its way, for logging out to wait for. */
const inFlight = new Set<Promise<void>>();
/** The delete controls on the page, by key ({@link offerDelete}). */
const offered: string[] = [];
const listeners = new Set<() => void>();
let snapshot: PendingDeleteSnapshot = { pending: [], hidden: new Set(), failures: [], notices: [] };

function publish() {
  snapshot = {
    pending: [...entries.values()].map(({ key, kind, id, message }) => ({ key, kind, id, message })),
    hidden: new Set([...[...entries.values()].flatMap(({ hides }) => hides), ...deleted]),
    failures,
    notices,
  };
  for (const listener of listeners) listener();
}

export function subscribePendingDeletes(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export const getPendingDeletes = (): PendingDeleteSnapshot => snapshot;

function clearTimer(entry: Entry) {
  if (entry.timer !== null) clearTimeout(entry.timer);
  entry.timer = null;
}

function startTimer(entry: Entry) {
  clearTimer(entry);
  entry.startedAt = Date.now();
  entry.timer = setTimeout(() => {
    void send(entry.key, false);
  }, entry.remaining);
}

const keysOf = (kind: DeleteKind, id: string, journeys: readonly string[] = []) => [
  deleteKey(kind, id),
  ...journeys.map((journey) => deleteKey('journey', journey)),
];

/** Hides the row and sends the `DELETE` after the undo window. A second
 * delete of something pending or on its way is ignored. One of something
 * already deleted means the page is out of date, so it runs `onDeleted`. */
export function scheduleDelete(input: ScheduleDeleteInput): void {
  const key = deleteKey(input.kind, input.id);
  if (entries.has(key)) return;
  if (deleted.has(key)) {
    if (!latest.has(key)) input.onDeleted?.();
    return;
  }
  const journeys = input.journeys ?? [];
  const entry: Entry = {
    key,
    journeys,
    forEarlierPage: false,
    hides: keysOf(input.kind, input.id, journeys),
    kind: input.kind,
    id: input.id,
    message: input.message,
    onDeleted: input.onDeleted,
    onRestored: input.onRestored,
    timer: null,
    remaining: DELETE_UNDO_WINDOW_MS,
    startedAt: 0,
  };
  entries.set(key, entry);
  failures = failures.filter((f) => f.key !== key);
  notices = notices.filter((n) => n.key !== key);
  if (!paused) startTimer(entry);
  publish();
}

/** Cancels a pending delete and shows the row again. */
export function undoDelete(key: string): void {
  const entry = entries.get(key);
  if (!entry) return;
  clearTimer(entry);
  entries.delete(key);
  publish();
  entry.onRestored?.();
}

/** Says that the page has a control that deletes `key`. A hidden row takes its
 * control along, so one that is still there after the delete is on a page that
 * is out of date. Returns the way to take it back. */
export function offerDelete(key: string): () => void {
  offered.push(key);
  return () => {
    offered.splice(offered.indexOf(key), 1);
  };
}

let paused = false;

/** Holds every timer while the visitor hovers or focuses the toast, so
 * keyboard and pointer users are never raced. */
export function pauseDeletes(): void {
  if (paused) return;
  paused = true;
  const now = Date.now();
  for (const entry of entries.values()) {
    if (entry.timer === null) continue;
    entry.remaining = Math.max(0, entry.remaining - (now - entry.startedAt));
    clearTimer(entry);
  }
}

export function resumeDeletes(): void {
  if (!paused) return;
  paused = false;
  for (const entry of entries.values()) startTimer(entry);
}

export function dismissFailure(key: string): void {
  failures = failures.filter((f) => f.key !== key);
  publish();
}

export function dismissNotice(key: string): void {
  notices = notices.filter((n) => n.key !== key);
  publish();
}

/** Sends a pending delete, its undo window over. */
async function send(key: string, keepalive: boolean): Promise<void> {
  const entry = entries.get(key);
  if (!entry) return;
  clearTimer(entry);
  entries.delete(key);
  const { kind, id, journeys } = entry;
  const at = Date.now();
  const stored =
    account !== null && storeDelete({ kind, id, account, at, ...(journeys.length > 0 && { journeys: [...journeys] }) });
  await deliver(entry, keepalive, stored ? at : null);
}

/** Sends one delete. `keepalive` lets the request outlive the page.
 * `storedAt` is when it was stored to be sent again, `null` if it wasn't. */
function deliver(item: Delivery, keepalive: boolean, storedAt: number | null): Promise<void> {
  for (const key of item.hides) deleted.add(key);
  publish();
  const sending = attempt(item, keepalive, storedAt, true).finally(() => inFlight.delete(sending));
  inFlight.add(sending);
  return sending;
}

/** A 404 counts as done: the row is already gone, whoever removed it. */
async function attempt(item: Delivery, keepalive: boolean, storedAt: number | null, retry: boolean): Promise<void> {
  const { key, kind } = item;
  const { failure } = DELETES[kind];
  const turn = {};
  latest.set(key, turn);
  let message: string | null = null;
  let alreadyGone = false;
  try {
    const response = await fetch(deleteUrl(item), { method: 'DELETE', keepalive });
    alreadyGone = response.status === 404;
    if (!response.ok && !alreadyGone) {
      message = await failureFromResponse(failure[0], failure[1], response);
    }
  } catch {
    message = describeFailure(failure[0], failure[1]);
    if (latest.get(key) === turn && storedAt !== null) {
      // The visitor may have left the page and come back to it: leaving cuts
      // a request off, and a later page may have had the answer since.
      if (storedDeleteAnswered(key, storedAt)) message = null;
      else if (retry && isStored(key)) return attempt(item, false, storedAt, false);
    }
  }
  if (message !== null && latest.get(key) !== turn) return;
  latest.delete(key);
  if (storedAt !== null) forgetStoredDelete(key, message === null && item.forEarlierPage);
  if (message === null) {
    // A newer request for it may have failed, and said so, before this answer.
    if (failures.some((f) => f.key === key)) {
      failures = failures.filter((f) => f.key !== key);
      for (const hidden of item.hides) deleted.add(hidden);
      publish();
    }
    await finish(item, alreadyGone);
    return;
  }
  failures = [...failures.filter((f) => f.key !== key), { key, message }];
  showAgain(item.hides);
  item.onRestored?.();
}

function showAgain(keys: readonly string[]): void {
  for (const key of keys) {
    deleted.delete(key);
    resent.delete(key);
  }
  hideDeletedRows([...resent]);
  publish();
}

/** How long the refresh and logging out wait to hear whether a train and its
 * own journeys are gone, and how long before asking again. */
const STILL_THERE_WAIT_MS = 2_000;

/** How long one such question may take. */
const STILL_THERE_LIMIT_MS = 5_000;

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Runs `onDeleted` once it is known what is left ({@link showKept}). When
 * that takes too long the page that sent the delete is refreshed meanwhile,
 * and once more if something turns up. A later page waits for the answer, as
 * it may not need a refresh. */
async function finish(item: Delivery, alreadyGone: boolean): Promise<void> {
  const { onDeleted, forEarlierPage } = item;
  const rowsOnly = (left: Left) => (left === 'nothing' ? alreadyGone : left === 'train');
  const asked = showKept(item, alreadyGone);
  const inTime = await Promise.race([asked, wait(STILL_THERE_WAIT_MS)]);
  if (inTime !== undefined) {
    onDeleted?.(rowsOnly(inTime));
    return;
  }
  if (!forEarlierPage) onDeleted?.(false);
  void asked.then((late) => {
    if (forEarlierPage || late !== 'nothing') onDeleted?.(rowsOnly(late));
  });
}

/** What is left after stopping tracking a train: nothing, only the train, or
 * a journey or something that couldn't be told. */
type Left = 'nothing' | 'train' | 'more';

/** Shows again what the api kept when it stopped tracking a train: the train,
 * if a journey that wasn't named uses it (a bigger one, or one made since the
 * page was), and any of its own journeys that was given another leg
 * meanwhile. Says so for the train, as "Stopped tracking" was shown. */
async function showKept({ key, kind, id, journeys }: Delivery, trainGone: boolean): Promise<Left> {
  if (kind === 'journey') return 'nothing';
  const askTrain = async () => {
    const answer = trainGone ? 'gone' : await stillThere(DELETES.train.url(id));
    if (answer === 'there') {
      const message = 'This train is still tracked, as one of your journeys uses it.';
      notices = [...notices.filter((n) => n.key !== key), { key, message }];
    }
    if (answer !== 'gone') showAgain([key]);
    return answer;
  };
  const askJourney = async (journey: string) => {
    const answer = await stillThere(DELETES.journey.url(journey));
    if (answer !== 'gone') showAgain([deleteKey('journey', journey)]);
    return answer;
  };
  const [train, ...own] = await Promise.all([askTrain(), ...journeys.map(askJourney)]);
  if (train === 'unknown' || own.some((answer) => answer !== 'gone')) return 'more';
  return train === 'there' ? 'train' : 'nothing';
}

/** Asks twice if it has to. What still isn't known then is shown again too:
 * the refresh takes away one that is gone, but can't show one that is hidden.
 * The api has nothing lighter to ask than the whole train or journey, but the
 * usual answer, a 404, is quick. */
async function stillThere(url: string, retry = true): Promise<'there' | 'gone' | 'unknown'> {
  const status = await statusOf(url);
  if (status === 200) return 'there';
  // A 401 is a visitor who has logged out.
  if (status === 404 || status === 401) return 'gone';
  if (!retry) return 'unknown';
  await wait(STILL_THERE_WAIT_MS);
  return stillThere(url, false);
}

/** 0 when there is no answer in time. */
async function statusOf(url: string): Promise<number> {
  const limit = new AbortController();
  const timer = setTimeout(() => limit.abort(), STILL_THERE_LIMIT_MS);
  try {
    return (await fetch(url, { signal: limit.signal })).status;
  } catch {
    return 0;
  } finally {
    clearTimeout(timer);
  }
}

const isStored = (key: string) => storedDeletes().some((entry) => deleteKey(entry.kind, entry.id) === key);

/** Says whose deletes these are, so that they are only sent again for the
 * same account. `null` (logged out) also drops the ones stored; `undefined`
 * (not known) leaves everything as it is. */
export function setDeletesAccount(id: string | null | undefined): void {
  if (id === undefined) {
    // Nothing is sent, so nothing is gone.
    hideDeletedRows([...resent]);
    return;
  }
  account = id;
  if (id === null) {
    keepStoredDeletesOf(null);
    resent.clear();
    hideDeletedRows([]);
  }
}

/** Sends again what an earlier page in this tab sent and got no answer to,
 * and keeps its rows hidden. `onChanged` runs after each answer, but not on a
 * new page after a 404, or when all that is left is a train that a journey
 * keeps: the page is up to date but for its rows, which are seen to. That is
 * the usual case, and a refresh that is still loading makes Firefox undo the
 * visitor's next full navigation (Next.js falls back to loading the current
 * page when the refresh is cut off). It does run then when the page still
 * offers the delete ({@link offerDelete}), or is `kept`: the browser kept it
 * from before. */
export function resendStoredDeletes(onChanged: () => void, kept = false): void {
  const unanswered = account === null ? [] : keepStoredDeletesOf(account);
  const items = unanswered.map(({ kind, id, journeys, at }) => ({
    at,
    item: {
      key: deleteKey(kind, id),
      kind,
      id,
      journeys: journeys ?? [],
      hides: keysOf(kind, id, journeys),
      forEarlierPage: true,
      onDeleted: (rowsOnly: boolean) => {
        const outOfDate = kept || keysOf(kind, id, journeys).some((key) => offered.includes(key));
        if (!rowsOnly || outOfDate) onChanged();
      },
      onRestored: onChanged,
    },
  }));
  for (const { item } of items) for (const key of item.hides) resent.add(key);
  hideDeletedRows([...resent]);
  for (const { item, at } of items) void deliver(item, false, at);
}

/** Sends every pending delete now, for a page that is being hidden or
 * closed. Uses `keepalive` so the browser finishes the requests. */
export function flushPendingDeletes(): void {
  void sendAll();
}

const sendAll = () => Promise.all([...entries.keys()].map((key) => send(key, true)));

/** How long logging out waits for the deletes. */
const SETTLE_TIMEOUT_MS = 5_000;

/** Sends every pending delete now and waits for the answers, and for those
 * of the ones already sent, for logging out: afterwards there is no session
 * to send them with. */
export async function settlePendingDeletes(): Promise<void> {
  void sendAll();
  if (inFlight.size === 0) return;
  await Promise.race([Promise.all(inFlight), new Promise((resolve) => setTimeout(resolve, SETTLE_TIMEOUT_MS))]);
}

/** Test reset. */
export function resetPendingDeletes(): void {
  for (const entry of entries.values()) clearTimer(entry);
  entries.clear();
  deleted.clear();
  failures = [];
  notices = [];
  paused = false;
  account = null;
  resent.clear();
  latest.clear();
  inFlight.clear();
  offered.length = 0;
  hideDeletedRows([]);
  publish();
}
