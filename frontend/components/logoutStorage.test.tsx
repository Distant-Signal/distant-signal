import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, renderHook, screen, waitFor } from '@testing-library/react';
import { KEPT_SKIP_KEY, keepSkip } from '@/lib/keptSkip';
import { finishLogoutEverywhere } from '@/lib/logoutEverywhere';
import { REGULAR_JOURNEY_DRAFT_KEY } from '@/lib/regularJourneys';
import { renderWithMantine } from '@/test/render';
import { DELETE_ACCOUNT_CONFIRMATION, DeleteAccountButton } from './DeleteAccountButton';
import { useLogout } from './useLogout';

const push = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, refresh: vi.fn() }),
  usePathname: () => '/account',
  useSearchParams: () => new URLSearchParams(''),
}));

// The next person to use the tab must not find what the last one was doing.
describe('what a tab keeps of a regular journey', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(null, { status: 204 })),
    );
    sessionStorage.clear();
    keepSkip('r_1', { dates: ['2026-11-10'], templateIds: ['r_1'] });
    expect(sessionStorage.getItem(KEPT_SKIP_KEY)).not.toBeNull();
    sessionStorage.setItem(REGULAR_JOURNEY_DRAFT_KEY, '{}');
  });
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    [
      'logging out',
      async () => {
        const { result } = renderHook(() => useLogout());
        await act(() => result.current.logout());
      },
    ],
    ['logging out everywhere', () => finishLogoutEverywhere(vi.fn(), new Response('{}'))],
    [
      'deleting the account',
      async () => {
        renderWithMantine(<DeleteAccountButton />);
        fireEvent.click(screen.getByRole('button', { name: 'Delete my account' }));
        fireEvent.change(await screen.findByLabelText(`Type "${DELETE_ACCOUNT_CONFIRMATION}" to confirm`), {
          target: { value: DELETE_ACCOUNT_CONFIRMATION },
        });
        fireEvent.click(screen.getByRole('button', { name: 'Confirm delete my account permanently' }));
        await waitFor(() => expect(push).toHaveBeenCalledWith('/account/deleted'));
      },
    ],
  ])('is cleared by %s', async (_how, leave) => {
    await leave();
    expect(sessionStorage.getItem(KEPT_SKIP_KEY)).toBeNull();
    expect(sessionStorage.getItem(REGULAR_JOURNEY_DRAFT_KEY)).toBeNull();
  });
});
