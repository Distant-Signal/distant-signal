'use client';

import { useLayoutEffect, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { handOverEarlyInput, heardOf } from '@/lib/earlyInput';

/** Round the page's content: keeps what was filled in before React took the
 * page over (`lib/earlyInput.ts`), in any field of any page. React calls
 * `onChangeCapture` here for every change it hears of, before the field's own
 * handler. */
export function KeepEarlyInput({ children }: { children: ReactNode }) {
  useLayoutEffect(() => {
    const early = window.dsEarlyInput;
    return early && handOverEarlyInput(early, () => flushSync(() => undefined));
  }, []);
  return (
    <div className="ds-contents" onChangeCapture={(event) => heardOf(event.target)}>
      {children}
    </div>
  );
}
