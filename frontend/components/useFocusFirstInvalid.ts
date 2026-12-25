'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

/** After a refused submit, moves focus to the form's first field with an
 * error, so its message is on screen and is read with the field (Mantine
 * links the two by `aria-describedby` and sets `aria-invalid`). The field is
 * scrolled to the middle: focus alone leaves it at the edge of the screen,
 * with the message just off it.
 *
 * `focusFirstInvalid` can be called in the same handler that sets the
 * errors: the focus moves once they have rendered. */
export function useFocusFirstInvalid<T extends HTMLElement>() {
  const formRef = useRef<T>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (attempt === 0) return;
    const field = formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
    field?.focus({ preventScroll: true });
    field?.scrollIntoView({ block: 'center' });
  }, [attempt]);
  const focusFirstInvalid = useCallback(() => setAttempt((count) => count + 1), []);
  return { formRef, focusFirstInvalid };
}
