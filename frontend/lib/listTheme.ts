import type { ComboboxProps, MantineThemeComponents, PopoverProps } from '@mantine/core';

/** Mantine theme settings for what a field or button opens: an option list, a
 * menu, or a calendar, whose popover is set through each date field.
 *
 * `hideDetached` is Mantine's own habit of hiding an open list once its field
 * is out of sight. A list taller than the room for it (a calendar with large
 * text on a small phone) then vanished before its end came into view, and a
 * tap landed on what was behind it. So:
 *
 * - on a page (`lib/theme.ts`) it is off: the list scrolls with the page;
 * - in a dialog (`DialogLists`) it is on: the list is drawn over the page, not
 *   in the dialog, and would hang outside it once the field scrolled away;
 * - in the filters panel (`ListFilterBar`) it is off, and the list is drawn in
 *   the panel. */
export function listTheme(
  settings: Pick<ComboboxProps & PopoverProps, 'hideDetached' | 'withinPortal'>,
): MantineThemeComponents {
  const calendar = { defaultProps: { popoverProps: settings } };
  return {
    Combobox: { defaultProps: settings },
    Menu: { defaultProps: settings },
    DateInput: calendar,
    DatePickerInput: calendar,
    DateTimePicker: calendar,
  };
}
