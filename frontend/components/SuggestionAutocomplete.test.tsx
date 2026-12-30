import { fireEvent, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { MantineProvider } from '@mantine/core';
import { theme } from '@/lib/theme';
import { renderWithMantine } from '@/test/render';
import { SuggestionAutocomplete } from './SuggestionAutocomplete';

const ROWS = [{ value: 'WOK', label: 'WOK' }];

function setUp() {
  const { rerender } = renderWithMantine(<SuggestionAutocomplete label="From" data={[]} />);
  const field = screen.getByRole('combobox', { name: 'From' });
  return {
    field,
    rowsArrive: () =>
      rerender(
        <MantineProvider theme={theme} env="test">
          <SuggestionAutocomplete label="From" data={ROWS} />
        </MantineProvider>,
      ),
  };
}

describe('SuggestionAutocomplete', () => {
  it('counts its list as open only when it has rows', () => {
    const { field, rowsArrive } = setUp();
    fireEvent.focus(field);
    fireEvent.click(field);
    fireEvent.change(field, { target: { value: 'wo' } });
    expect(field).toHaveAttribute('aria-expanded', 'false');
    // What a dialog's Escape looks at.
    expect(field).not.toHaveAttribute('data-mantine-stop-propagation');

    rowsArrive();
    expect(field).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('option', { name: 'WOK' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('option', { name: 'WOK' }));
    expect(field).toHaveValue('WOK');
    expect(field).toHaveAttribute('aria-expanded', 'false');
  });

  it.each([
    ['the field was left', (field: HTMLElement) => fireEvent.blur(field)],
    ['Escape was pressed', (field: HTMLElement) => fireEvent.keyDown(field, { key: 'Escape' })],
  ])('stays closed when rows arrive after %s', (_, leave) => {
    const { field, rowsArrive } = setUp();
    fireEvent.focus(field);
    leave(field);
    rowsArrive();
    expect(field).toHaveAttribute('aria-expanded', 'false');
  });
});
