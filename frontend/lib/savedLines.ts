import { mergeSharedCustomLines } from './sharedCustomLines';
import type { LineSummary, SharedGroupCustomLine } from './types';

/** A custom line the visitor may search the incident archive by: one they
 * made, or one shared with a group they are in. */
export interface SavedLine {
  id: string;
  name: string;
  /** Who shared it, for a line that isn't the visitor's own. */
  sharedBy: string | null;
  isOwn: boolean;
  /** Whether it is known to have no operators, so that no incident can be on
   * it for its operator alone. Not known for a shared line. */
  hasNoOperators: boolean;
}

/** What a page load found: `null` is a list that couldn't be loaded, which
 * isn't the same as an empty one. */
export interface SavedLinesLoad {
  own: SavedLine[] | null;
  shared: SavedLine[] | null;
  /** `null` when it couldn't be told. */
  loggedIn: boolean | null;
}

/** The visitor's own custom lines, and those shared with them. `lines` is
 * `null` when they couldn't be loaded; `shared` is `undefined` for that, and
 * `null` when the visitor is logged out, so has no lines at all. */
export function savedLines(
  lines: readonly LineSummary[] | null,
  shared: SharedGroupCustomLine[] | null | undefined,
): SavedLinesLoad {
  if (shared === null) return { own: [], shared: [], loggedIn: false };
  const own = (lines ?? [])
    .filter((line) => line.source === 'custom')
    .map((line) => ({
      id: line.id,
      name: line.name,
      sharedBy: null,
      isOwn: true,
      hasNoOperators: line.operators.length === 0,
    }));
  const ownIds = new Set(own.map((line) => line.id));
  return {
    own: lines === null ? null : own,
    shared:
      shared === undefined
        ? null
        : mergeSharedCustomLines(shared, ownIds).map(({ line, groupNames }) => ({
            id: line.lineId,
            name: line.lineName,
            sharedBy: line.grantedByName ?? groupNames.join(', '),
            isOwn: false,
            hasNoOperators: false,
          })),
    loggedIn: shared === undefined ? null : true,
  };
}

const KEY_PREFIX = 'saved-';
/** What every custom line's id starts with. */
const ID_PREFIX = 'custom-';

/** What stands for a custom line in a link. Its id has its name in it
 * (`custom-mums-house-to-work-k3x9q2ab`), and a link may be sent to anyone or
 * end up in a log, so this is a 64-bit FNV-1a hash of the id instead. Only
 * somebody who may use the line can turn it back, by hashing the ids of their
 * own lines ({@link lineFromParam}). It isn't a secret: the api decides who
 * may use a line, by its id. */
export function savedLineKey(id: string): string {
  let hash = 0xcbf29ce484222325n;
  for (const byte of new TextEncoder().encode(id)) {
    hash = BigInt.asUintN(64, (hash ^ BigInt(byte)) * 0x100000001b3n);
  }
  return `${KEY_PREFIX}${hash.toString(16).padStart(16, '0')}`;
}

/** `lineId` as a link has it: a custom line's key, whether or not the visitor
 * still has the line, so its name never gets into an address. */
export function lineForUrl(lineId: string): string {
  return lineId.startsWith(ID_PREFIX) ? savedLineKey(lineId) : lineId;
}

/** The line id `?line=` asks for. A custom line the visitor may not use, or
 * that doesn't exist, stays as it was written: {@link isUnavailableLine}. */
export function lineFromParam(param: string, saved: readonly SavedLine[]): string {
  return saved.find((line) => savedLineKey(line.id) === param)?.id ?? param;
}

/** Whether `lineId` is a custom line this visitor has no such line for. The
 * page says the same whether it is somebody else's or nobody's, and doesn't
 * ask the api. */
export function isUnavailableLine(lineId: string | null, saved: readonly SavedLine[]): boolean {
  if (lineId === null || saved.some((line) => line.id === lineId)) return false;
  return lineId.startsWith(KEY_PREFIX) || lineId.startsWith(ID_PREFIX);
}
