import { describe, it, expect, vi } from 'vitest';
import { useState } from 'react';
import { Modal } from '@mantine/core';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { renderWithMantine } from '@/test/render';
import { DateInput, DatePickerInput, DateTimePicker } from './LazyDateFields';

// vitest.setup.ts swaps these wrappers for the real fields everywhere else.
vi.unmock('@/components/LazyDateFields');

function Dialog({ onClose }: { onClose: () => void }) {
  const [opened, setOpened] = useState(true);
  const close = () => {
    setOpened(false);
    onClose();
  };
  return (
    <Modal opened={opened} onClose={close} title="Add a date">
      <DateInput label="Date" />
    </Modal>
  );
}

// The first render imports @mantine/dates for real, which can be slow.
const LOAD = { timeout: 10_000 };

describe('LazyDateFields', () => {
  it('holds the field with a read-only input of the same label, then renders the real picker', async () => {
    renderWithMantine(<DateInput label="Service date" placeholder="Pick a day" description="UK time." />);
    const placeholder = screen.getByLabelText('Service date');
    expect(placeholder).toHaveAttribute('readonly');
    expect(placeholder).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByText('UK time.')).toBeInTheDocument();

    const field = await screen.findByRole('textbox', { name: 'Service date', busy: false }, LOAD);
    expect(field).not.toHaveAttribute('aria-busy');
    expect(field).toHaveAttribute('placeholder', 'Pick a day');
  });

  it('passes the value through to the real picker', async () => {
    renderWithMantine(<DatePickerInput label="From" valueFormat="YYYY-MM-DD" value="2026-10-24" onChange={vi.fn()} />);
    expect(await screen.findByRole('button', { name: 'From' }, LOAD)).toHaveTextContent('2026-10-24');
  });

  it('loads the date-and-time picker too', async () => {
    renderWithMantine(<DateTimePicker label="Scheduled departure" placeholder="Pick date and time" />);
    expect(await screen.findByRole('button', { name: 'Scheduled departure' }, LOAD)).toHaveTextContent(
      'Pick date and time',
    );
  });

  it("closes only the calendar on a dialog's first Escape", async () => {
    const onClose = vi.fn();
    renderWithMantine(<Dialog onClose={onClose} />);
    const field = await screen.findByRole('textbox', { name: 'Date', busy: false }, LOAD);
    fireEvent.click(field);
    await waitFor(() => expect(document.querySelector('[data-dates-dropdown]')).toBeInTheDocument());

    fireEvent.keyDown(field, { key: 'Escape' });
    await waitFor(() => expect(document.querySelector('[data-dates-dropdown]')).not.toBeInTheDocument());
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.keyDown(field, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['date picker', <DatePickerInput key="date" label="Date" />],
    ['date and time picker', <DateTimePicker key="time" label="Date" />],
  ])('closes only the calendar of a %s that has yet to take the focus', async (_, picker) => {
    const onClose = vi.fn();
    renderWithMantine(
      <Modal opened onClose={onClose} title="Add a date">
        {picker}
      </Modal>,
    );
    const field = await screen.findByRole('button', { name: 'Date' }, LOAD);
    fireEvent.click(field);
    expect(document.querySelector('[data-dates-dropdown]')).toBeInTheDocument();

    fireEvent.keyDown(field, { key: 'Escape' });
    expect(document.querySelector('[data-dates-dropdown]')).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.keyDown(field, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('still brings a date and time past its maxDate back when the calendar closes', async () => {
    const onChange = vi.fn();
    const onDropdownClose = vi.fn();
    renderWithMantine(
      <DateTimePicker
        label="Date"
        value="2026-10-24 18:00:00"
        maxDate="2026-10-24 12:00:00"
        onChange={onChange}
        onDropdownClose={onDropdownClose}
      />,
    );
    const field = await screen.findByRole('button', { name: 'Date' }, LOAD);
    fireEvent.click(field);
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.keyDown(document.querySelector('[data-dates-dropdown] button')!, { key: 'Escape' });
    expect(onChange).toHaveBeenCalledExactlyOnceWith('2026-10-24 12:00:00');
    expect(onDropdownClose).toHaveBeenCalledTimes(1);
  });
});
