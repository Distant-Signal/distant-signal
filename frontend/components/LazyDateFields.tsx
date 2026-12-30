'use client';

import {
  lazy,
  Suspense,
  useState,
  type ComponentType,
  type KeyboardEvent,
  type KeyboardEventHandler,
  type ReactNode,
} from 'react';
import { TextInput, useProps } from '@mantine/core';
import type { DateInputProps, DatePickerInputProps, DatePickerType, DateTimePickerProps } from '@mantine/dates';

// `@mantine/dates`' calendar fields (and the calendar, popover and dayjs
// code behind them) are a sizeable chunk that only a few forms use, several
// of them inside modals. These wrappers load that chunk on demand
// (`dateFields.impl.ts`), so it stays out of every page's first load. Use
// them in place of the `@mantine/dates` imports; `TimeInput` is a plain
// input with no calendar, so it stays a direct import.
//
// Until the chunk arrives the field renders as a read-only `TextInput` with
// the same label, description and placeholder, so it takes the same space
// and nothing around it moves. On the server React waits for the chunk and
// streams the real field, so a field visible on load arrives as it did
// before; hydrating it waits for the chunk too.

const loadFields = () => import('./dateFields.impl');

// `lazy` needs a plain component type; the wrappers below keep the real
// (generic) prop types at the call sites.
type AnyProps = Record<string, unknown>;
const LazyDateInput = lazy(() => loadFields().then((m) => ({ default: m.DateInput as ComponentType<AnyProps> })));
const LazyDatePickerInput = lazy(() =>
  loadFields().then((m) => ({ default: m.DatePickerInput as ComponentType<AnyProps> })),
);
const LazyDateTimePicker = lazy(() =>
  loadFields().then((m) => ({ default: m.DateTimePicker as ComponentType<AnyProps> })),
);

interface FieldShape {
  label?: ReactNode;
  description?: ReactNode;
  placeholder?: string | undefined;
  required?: boolean | undefined;
  withAsterisk?: boolean | undefined;
  error?: ReactNode;
  disabled?: boolean | undefined;
}

/** Same box as the real field: a picker input is a Mantine `Input` too. */
function FieldPlaceholder({ label, description, placeholder, required, withAsterisk, error, disabled }: FieldShape) {
  return (
    <TextInput
      label={label}
      description={description}
      error={error}
      {...(placeholder !== undefined && { placeholder })}
      {...(required !== undefined && { required })}
      {...(withAsterisk !== undefined && { withAsterisk })}
      {...(disabled !== undefined && { disabled })}
      readOnly
      aria-busy
      // Not a tab stop: the real field replaces this input when the chunk
      // arrives, and focus on a replaced element drops to the page (a keyboard
      // user's first Tab into a filter panel lost its place that way).
      tabIndex={-1}
    />
  );
}

type CalendarPopover = DateInputProps['popoverProps'];

/** Whether a field's calendar is open, and the popover settings that report
 * it. `popoverProps` are the field's own with the theme's (`lib/listTheme.ts`),
 * which ones passed on their own would replace. */
function useCalendarOpen(popoverProps: CalendarPopover) {
  const [calendarOpen, setCalendarOpen] = useState(false);
  return {
    calendarOpen,
    popoverProps: {
      ...popoverProps,
      onOpen: () => {
        setCalendarOpen(true);
        popoverProps?.onOpen?.();
      },
      onClose: () => {
        setCalendarOpen(false);
        popoverProps?.onClose?.();
      },
    },
  };
}

/** Focus stays in this field while its calendar is open, and a dialog closes
 * on any Escape whose target isn't marked as handling it itself. Mantine
 * marks its option lists and the pickers' calendars, not this field, so
 * Escape on an open calendar closed the whole dialog. */
export function DateInput(props: DateInputProps) {
  const { calendarOpen, popoverProps } = useCalendarOpen(useProps('DateInput', null, props).popoverProps);
  return (
    <Suspense fallback={<FieldPlaceholder {...props} />}>
      <LazyDateInput
        {...(props as AnyProps)}
        data-mantine-stop-propagation={calendarOpen || undefined}
        popoverProps={popoverProps}
      />
    </Suspense>
  );
}

/** A picker is a button, and its calendar takes the focus just after it opens.
 * An Escape before then goes to the button, where it closed the dialog around
 * it and not the calendar. */
function usePickerEscape(
  popoverProps: CalendarPopover,
  onKeyDown: KeyboardEventHandler<HTMLButtonElement> | undefined,
) {
  const { calendarOpen, ...calendar } = useCalendarOpen(popoverProps);
  return {
    ...calendar,
    'data-mantine-stop-propagation': calendarOpen || undefined,
    onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => {
      onKeyDown?.(event);
      if (event.key !== 'Escape' || !calendarOpen) return;
      const button = event.currentTarget;
      // A picker has no other way to be closed from outside: its button toggles.
      button.click();
      // After the closing calendar's own move of the focus.
      window.setTimeout(() => button.focus({ preventScroll: true }), 0);
    },
  };
}

export function DatePickerInput<Type extends DatePickerType = 'default'>(props: DatePickerInputProps<Type>) {
  const escape = usePickerEscape(useProps('DatePickerInput', null, props).popoverProps, props.onKeyDown);
  return (
    <Suspense fallback={<FieldPlaceholder {...props} />}>
      <LazyDatePickerInput {...(props as AnyProps)} {...escape} />
    </Suspense>
  );
}

export function DateTimePicker(props: DateTimePickerProps) {
  const escape = usePickerEscape(useProps('DateTimePicker', null, props).popoverProps, props.onKeyDown);
  return (
    <Suspense fallback={<FieldPlaceholder {...props} />}>
      <LazyDateTimePicker {...(props as AnyProps)} {...escape} />
    </Suspense>
  );
}
