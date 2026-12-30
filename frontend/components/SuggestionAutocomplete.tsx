'use client';

import { useState } from 'react';
import { Autocomplete, VisuallyHidden, type AutocompleteProps } from '@mantine/core';
import { NO_MATCH_OPTION_VALUE, type AutocompleteOptionLike } from '@/lib/autocompleteNoMatch';

type Props = Omit<
  AutocompleteProps,
  'data' | 'dropdownOpened' | 'onDropdownOpen' | 'onDropdownClose' | 'inputContainer'
> & {
  /** From `suggestionAutocompleteProps`. */
  data: AutocompleteOptionLike[];
  /** What else the field's polite status has to say. */
  announcement?: string;
};

/** Mantine's `Autocomplete` over live suggestions, its list open only when it
 * has rows, as in `CodeLookupField`. On its own it counts the list as open
 * from the moment it has focus: "expanded" to a screen reader with nothing to
 * show, and an Escape of its own to close.
 *
 * Its polite status says when nothing matched: the row that shows it is a
 * disabled one, which a screen reader never comes to. */
export function SuggestionAutocomplete({ data, announcement = '', onBlur, onKeyDown, ...props }: Props) {
  // Whether the list should show as soon as it has something in it.
  const [wanted, setWanted] = useState(false);
  const open = wanted && data.length > 0;
  const noMatch = open ? data.find((option) => option.value === NO_MATCH_OPTION_VALUE) : undefined;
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
      inputContainer={(children) => (
        <>
          {children}
          <VisuallyHidden role="status" aria-live="polite">
            {noMatch?.label ?? announcement}
          </VisuallyHidden>
        </>
      )}
    />
  );
}
