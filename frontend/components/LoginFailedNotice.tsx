'use client';

import { useEffect, useState } from 'react';
import { Alert } from '@mantine/core';
import { useMounted } from '@mantine/hooks';
import { describeFailure } from '@/lib/failure';
import { replaceUrlParams } from '@/lib/useUrlFilterSync';

/** Says that a login failed or was cancelled: the api sends the visitor
 * back with `login=failed`. Added once the page has mounted, because a
 * screen reader announces an alert that appears, not one already in the
 * HTML. The marker then leaves the address, so neither a reload nor a
 * copied link says it again.
 *
 * Render it always, with `failed` from the address: the 30-second refresh
 * renders the page from the cleaned address, and the notice stays because
 * it was `failed` when it was first shown. */
export function LoginFailedNotice({ failed }: { failed: boolean }) {
  const [shown] = useState(failed);
  const mounted = useMounted();
  useEffect(() => {
    // Not in the first effect: that runs before the router's own, which is
    // what makes `history.replaceState` keep Next's state for this history
    // entry (Back needs it) and tell the router the new address.
    if (!mounted || !shown) return;
    window.history.replaceState(null, '', replaceUrlParams(window.location.href, ['login'], {}));
  }, [mounted, shown]);
  return mounted && shown ? <Alert color="red">{describeFailure('log', 'you in')}</Alert> : null;
}
