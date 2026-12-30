import { useState } from 'react';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderWithMantine } from '@/test/render';
import type { Suggestion } from '@/lib/types';
import { useSuggestions } from '@/lib/useSuggestions';
import { SuggestionTagsInput } from './SuggestionTagsInput';

const WOKING: Suggestion = { code: 'WOK', name: 'Woking' };
const search = async () => [WOKING];

function Harness() {
  const [value, setValue] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const { suggestions } = useSuggestions(query, search);
  return (
    <SuggestionTagsInput
      label="Stations"
      value={value}
      onChange={setValue}
      onSearchChange={setQuery}
      suggestions={suggestions}
    />
  );
}

describe('SuggestionTagsInput', () => {
  it('counts its list as open only when it has rows not already chosen', async () => {
    renderWithMantine(<Harness />);
    const field = screen.getByRole('combobox', { name: 'Stations' });
    // Mantine leaves out changes to a field without the focus.
    act(() => field.focus());
    expect(field).toHaveAttribute('aria-expanded', 'false');
    expect(field).not.toHaveAttribute('data-mantine-stop-propagation');

    fireEvent.change(field, { target: { value: 'wok' } });
    fireEvent.click(await screen.findByRole('option', { name: 'WOK · Woking' }));
    expect(screen.getByText('WOK')).toBeInTheDocument();
    await waitFor(() => expect(field).toHaveAttribute('aria-expanded', 'false'));

    // Only what is already chosen matches: nothing to offer.
    fireEvent.change(field, { target: { value: 'wok' } });
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(field).toHaveAttribute('aria-expanded', 'false');
  });
});
