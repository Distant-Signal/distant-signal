/* How many times a journey changes vehicle: one count for the planner's
 * cards, regular journeys, the other ways after a missed train and shared
 * journey previews. The api's own `changeCount` leaves out Tube and DLR
 * rides between two trains. */

export interface ChangeCount {
  changes: number;
  /** One vehicle from end to end, walks aside. */
  single: boolean;
  /** One vehicle from end to end and nothing else, not even a walk. */
  direct: boolean;
}

/** Changes from each vehicle to the next, whatever they are, from each leg's
 * mode ("train", "tube"). A walk isn't counted, nor is a "transfer" that
 * doesn't say what it is, though with one it is never `single` either. */
export function countChanges(modes: readonly string[]): ChangeCount {
  const vehicles = modes.filter((mode) => mode !== 'walk' && mode !== 'transfer').length;
  const single = vehicles === 1 && !modes.includes('transfer');
  return { changes: Math.max(0, vehicles - 1), single, direct: single && modes.length === 1 };
}

/** A saved or suggested journey's changes, from its legs. */
export function countLegChanges(
  legs: readonly { kind: string; transitMode?: string | null | undefined }[],
): ChangeCount {
  return countChanges(legs.map((leg) => (leg.kind === 'untracked' ? (leg.transitMode ?? 'transfer') : 'train')));
}

/** "0 changes", "1 change". */
export function changesLabel(changes: number): string {
  return `${changes} ${changes === 1 ? 'change' : 'changes'}`;
}

/** "direct", or "1 change". */
export function directOrChanges(count: ChangeCount): string {
  return count.direct ? 'direct' : changesLabel(count.changes);
}
