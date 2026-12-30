'use client';

import { TagsInput, type TagsInputProps } from '@mantine/core';
import { suggestionOptionLabel } from '@/lib/suggestionAutocomplete';
import type { Suggestion } from '@/lib/types';
import { useOpenWithRows } from '@/lib/useOpenWithRows';

type Props = Pick<TagsInputProps, 'label' | 'placeholder' | 'onChange' | 'onSearchChange' | 'renderPill'> & {
  /** The codes chosen so far. */
  value: string[];
  suggestions: Suggestion[];
};

/** Mantine's `TagsInput` over live suggestions, its list open only when it has
 * rows (`useOpenWithRows`). */
export function SuggestionTagsInput({ value, suggestions, ...props }: Props) {
  // One already chosen isn't offered again, so a list of nothing else is empty.
  const rows = suggestions.filter((suggestion) => !value.includes(suggestion.code));
  return (
    <TagsInput
      {...props}
      {...useOpenWithRows(rows.length > 0)}
      value={value}
      data={rows.map((row) => ({ value: row.code, label: suggestionOptionLabel(row) }))}
      // The api has matched them already; Mantine's own filter could hide them all.
      filter={({ options }) => options}
    />
  );
}
