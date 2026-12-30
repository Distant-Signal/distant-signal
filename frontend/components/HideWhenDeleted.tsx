'use client';

import { useSyncExternalStore, type ReactNode } from 'react';
import { deleteKey, getPendingDeletes, subscribePendingDeletes, type DeleteKind } from '@/lib/pendingDeletes';

const EMPTY = getPendingDeletes();

const useHidden = () => useSyncExternalStore(subscribePendingDeletes, getPendingDeletes, () => EMPTY).hidden;

/** Renders nothing while the journey or train is waiting out its undo
 * window, or once it is deleted, so a row disappears the moment the delete
 * is confirmed and comes back on Undo or if the delete fails. The page
 * itself is a Server Component and still lists the row until it refreshes.
 *
 * `data-deletable` lets `hideDeletedRows` (`lib/storedDeletes.ts`) hide the
 * server's HTML too, before this runs. */
export function HideWhenDeleted({
  kind,
  id,
  listItem = false,
  children,
}: {
  kind: DeleteKind;
  id: string;
  /** Wraps the row in an `li` instead of a `div`. */
  listItem?: boolean;
  children: ReactNode;
}) {
  const hidden = useHidden();
  const key = deleteKey(kind, id);
  if (hidden.has(key)) return null;
  return listItem ? <li data-deletable={key}>{children}</li> : <div data-deletable={key}>{children}</div>;
}

/** Shows `fallback` once every one of `rows` is hidden, in place of a list
 * that would be empty and the heading over it. */
export function UnlessAllDeleted({
  rows,
  fallback = null,
  children,
}: {
  /** `null` for a row that can't be deleted. */
  rows: readonly ({ kind: DeleteKind; id: string } | null)[];
  fallback?: ReactNode;
  children: ReactNode;
}) {
  const hidden = useHidden();
  return rows.every((row) => row !== null && hidden.has(deleteKey(row.kind, row.id))) ? fallback : children;
}
