'use client';

import { useState } from 'react';
import { Autocomplete, type AutocompleteProps } from '@mantine/core';
import type { AutocompleteOptionLike } from '@/lib/autocompleteNoMatch';

type Props = Omit<AutocompleteProps, 'data' | 'dropdownOpened' | 'onDropdownOpen' | 'onDropdownClose'> & {
  /** From `suggestionAutocompleteProps`. */
  data: AutocompleteOptionLike[];
};

/** Mantine's `Autocomplete` over live suggestions, its list open only when it
 * has rows, as in `CodeLookupField`. On its own it counts the list as open
 * from the moment it has focus: "expanded" to a screen reader with nothing to
 * show, and an Escape of its own to close. */
export function SuggestionAutocomplete({ data, onBlur, onKeyDown, ...props }: Props) {
  // Whether the list should show as soon as it has something in it.
  const [wanted, setWanted] = useState(false);
  const open = wanted && data.length > 0;
  return (
    <Autocomplete
      {...props}
      data={data}
      dropdownOpened={open}
      onDropdownOpen={() => setWanted(true)}
      onDropdownClose={() => setWanted(false)}
      // Mantine reports only a list that was showing as closed. One left, or
      // dismissed, before its rows came would open when they did.
      onBlur={(event) => {
        setWanted(false);
        onBlur?.(event);
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') setWanted(false);
        onKeyDown?.(event);
      }}
    />
  );
}
