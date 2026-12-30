'use client';

import { Autocomplete, VisuallyHidden, type AutocompleteProps } from '@mantine/core';
import { NO_MATCH_OPTION_VALUE, type AutocompleteOptionLike } from '@/lib/autocompleteNoMatch';
import { useOpenWithRows } from '@/lib/useOpenWithRows';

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
 * has rows (`useOpenWithRows`).
 *
 * Its polite status says when nothing matched: the row that shows it is a
 * disabled one, which a screen reader never comes to. */
export function SuggestionAutocomplete({ data, announcement = '', onBlur, onKeyDown, ...props }: Props) {
  const list = useOpenWithRows(data.length > 0);
  const noMatch = list.dropdownOpened ? data.find((option) => option.value === NO_MATCH_OPTION_VALUE) : undefined;
  return (
    <Autocomplete
      {...props}
      data={data}
      {...list}
      onBlur={(event) => {
        list.onBlur();
        onBlur?.(event);
      }}
      onKeyDown={(event) => {
        list.onKeyDown(event);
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
