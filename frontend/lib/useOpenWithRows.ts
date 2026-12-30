'use client';

import { useState, type KeyboardEvent } from 'react';

/** For a Mantine field over live suggestions: its list open only when it has
 * rows, as in `CodeLookupField`. On its own such a field counts its list as
 * open from the moment it has focus: "expanded" to a screen reader with
 * nothing to show, and an Escape of its own to close. */
export function useOpenWithRows(hasRows: boolean) {
  // Whether the list should show as soon as it has something in it.
  const [wanted, setWanted] = useState(false);
  return {
    dropdownOpened: wanted && hasRows,
    onDropdownOpen: () => setWanted(true),
    onDropdownClose: () => setWanted(false),
    // Mantine reports only a list that was showing as closed. One left, or
    // dismissed, before its rows came would open when they did.
    onBlur: () => setWanted(false),
    onKeyDown: (event: KeyboardEvent) => {
      if (event.key === 'Escape') setWanted(false);
    },
  };
}
