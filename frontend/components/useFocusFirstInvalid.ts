'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

/** After a refused submit, moves focus to the form's first field with an
 * error, so its message is on screen and is read with the field (Mantine
 * links the two by `aria-describedby` and sets `aria-invalid`).
 *
 * `focusFirstInvalid` can be called in the same handler that sets the
 * errors: the focus moves once they have rendered. */
export function useFocusFirstInvalid<T extends HTMLElement>() {
  const formRef = useRef<T>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (attempt > 0) formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [attempt]);
  const focusFirstInvalid = useCallback(() => setAttempt((count) => count + 1), []);
  return { formRef, focusFirstInvalid };
}
