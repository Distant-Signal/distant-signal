/**
 * Deletes that have been sent but not yet answered, kept in this tab so the
 * next page can send them again (`lib/pendingDeletes.ts`).
 *
 * A page that is being left sends its deletes with a `keepalive` fetch, which
 * the browser should finish after the page has gone. Chromium drops some of
 * them, so the journey was still there after "Journey deleted" (DS-1317).
 * Sending one twice is safe: the second gets a 404, which counts as done, or
 * for a train that stays, names journeys that are gone (`deleteUrl`).
 *
 * Only a delete whose undo window is over is kept, so one that was undone
 * never is. An entry has what was deleted (kind and id, and the ids of a
 * train's own journeys), whose it is and when it was sent, and nothing about
 * the journey itself. In a plain module, so the root layout, a Server
 * Component, can read {@link STORED_DELETES_SCRIPT}.
 */

export type DeleteKind = 'journey' | 'train';

export const deleteKey = (kind: DeleteKind, id: string): string => `${kind}:${id}`;

export const STORED_DELETES_KEY = 'ds-unfinished-deletes';

/** How long an entry is sent again for. Enough for a slow page, or a look at
 * another site and back. Short, so that a delete isn't carried out long after
 * the visitor left, when they may have seen that it didn't happen and be
 * using the journey again. It can't undo a restore from "Recently deleted": a
 * restored journey has a new id. */
export const STORED_DELETE_MAX_AGE_MS = 5 * 60_000;

export interface StoredDelete {
  kind: DeleteKind;
  id: string;
  /** The account that deleted it (`SessionInfo.id`). */
  account: string;
  /** When it was sent, in ms since the epoch. */
  at: number;
  /** The journeys that go with a train, to hide their rows as well. */
  journeys?: string[] | undefined;
  /** A later page was told it is done. */
  done?: boolean | undefined;
}

/** Ids go into a URL and a selector. */
const ID = /^[\w-]{1,64}$/;

function isStoredDelete(value: unknown): value is StoredDelete {
  const entry = value as Partial<StoredDelete> | null;
  return (
    (entry?.kind === 'journey' || entry?.kind === 'train') &&
    typeof entry.id === 'string' &&
    ID.test(entry.id) &&
    typeof entry.account === 'string' &&
    typeof entry.at === 'number' &&
    (entry.journeys === undefined || (Array.isArray(entry.journeys) && entry.journeys.every((id) => ID.test(id))))
  );
}

/** What is stored and young enough, the answered ones too. A clock that was
 * put back makes one look sent in the future: it is as good as any other, for
 * as long. */
function read(): StoredDelete[] {
  try {
    const parsed: unknown = JSON.parse(window.sessionStorage.getItem(STORED_DELETES_KEY) ?? '[]');
    if (!Array.isArray(parsed)) return [];
    const now = Date.now();
    return parsed.filter(isStoredDelete).filter(({ at }) => Math.abs(now - at) < STORED_DELETE_MAX_AGE_MS);
  } catch {
    return [];
  }
}

const unanswered = (entries: readonly StoredDelete[]) => entries.filter(({ done }) => !done);

/** The deletes with no answer yet; none when storage is blocked. */
export function storedDeletes(): StoredDelete[] {
  return unanswered(read());
}

function write(entries: readonly StoredDelete[]): boolean {
  try {
    if (entries.length === 0) window.sessionStorage.removeItem(STORED_DELETES_KEY);
    else window.sessionStorage.setItem(STORED_DELETES_KEY, JSON.stringify(entries));
    return true;
  } catch {
    return false;
  }
}

const keyOf = (entry: StoredDelete) => deleteKey(entry.kind, entry.id);

/** False when it couldn't be kept. */
export function storeDelete(entry: StoredDelete): boolean {
  return ID.test(entry.id) && write([...read().filter((other) => keyOf(other) !== keyOf(entry)), entry]);
}

/** Drops an entry. With `done`, notes instead that it was answered, for a page
 * before this one that the visitor may come back to
 * ({@link storedDeleteAnswered}). */
export function forgetStoredDelete(key: string, done: boolean): void {
  write(
    read().flatMap((entry) => {
      if (keyOf(entry) !== key) return [entry];
      if (!done) return [];
      const { kind, id, account, at } = entry;
      return [{ kind, id, account, at, done }];
    }),
  );
}

/** Whether another page in this tab was told that `key`, stored at `at`, is
 * done. */
export function storedDeleteAnswered(key: string, at: number): boolean {
  return read().some((entry) => entry.done && entry.at === at && keyOf(entry) === key);
}

/** Drops every entry that isn't `account`'s, and those too old. Returns the
 * ones with no answer yet. */
export function keepStoredDeletesOf(account: string | null): StoredDelete[] {
  const kept = read().filter((entry) => entry.account === account);
  write(kept);
  return unanswered(kept);
}

const STYLE_ID = 'ds-unfinished-deletes-style';

/** Hides the rows of `keys` (`HideWhenDeleted` marks them), in HTML that
 * React hasn't taken over yet as well. */
export function hideDeletedRows(keys: readonly string[]): void {
  const style = document.getElementById(STYLE_ID);
  if (keys.length === 0) {
    style?.remove();
    return;
  }
  const sheet = style ?? document.head.appendChild(Object.assign(document.createElement('style'), { id: STYLE_ID }));
  sheet.textContent = `${keys.map((key) => `[data-deletable="${key}"]`).join(',')}{display:none!important}`;
}

/** Inline script the root layout runs as the first thing in `<body>`: hides
 * what is about to be deleted again before the page paints, as the server
 * still lists it. The same checks as {@link storedDeletes}, but for the
 * account, which isn't known yet: another account's page has no such rows. */
export const STORED_DELETES_SCRIPT = `try{var d=JSON.parse(sessionStorage.getItem(${JSON.stringify(STORED_DELETES_KEY)})||"[]"),n=Date.now(),k=d.filter(function(e){return(e.kind==="journey"||e.kind==="train")&&[e.id].concat(e.journeys||[]).every(function(i){return ${ID.toString()}.test(i)})&&!e.done&&Math.abs(n-e.at)<${String(STORED_DELETE_MAX_AGE_MS)}}).reduce(function(a,e){return a.concat(e.kind+":"+e.id,(e.journeys||[]).map(function(i){return"journey:"+i}))},[]).map(function(x){return'[data-deletable="'+x+'"]'});if(k.length){var s=document.createElement("style");s.id=${JSON.stringify(STYLE_ID)};s.textContent=k.join(",")+"{display:none!important}";document.head.appendChild(s)}}catch(e){}`;
