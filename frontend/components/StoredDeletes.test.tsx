import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { StoredDeletes } from './StoredDeletes';
import { HideWhenDeleted } from './HideWhenDeleted';
import { getPendingDeletes, resetPendingDeletes } from '@/lib/pendingDeletes';
import { STORED_DELETES_KEY, storeDelete, storedDeletes } from '@/lib/storedDeletes';

const refresh = vi.fn();
const router = { refresh };
vi.mock('next/navigation', () => ({ useRouter: () => router }));

const fetchMock = vi.fn();

/** The page after the one that sent the delete and got no answer. */
const page = (accountId: string | null | undefined) => (
  <>
    <StoredDeletes accountId={accountId} />
    <HideWhenDeleted kind="journey" id="j_1">
      Trip to York
    </HideWhenDeleted>
  </>
);

describe('StoredDeletes', () => {
  beforeEach(() => {
    sessionStorage.clear();
    refresh.mockClear();
    fetchMock.mockReset();
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);
    storeDelete({ kind: 'journey', id: 'j_1', account: 'alex', at: Date.now() });
  });
  afterEach(() => {
    resetPendingDeletes();
    sessionStorage.clear();
    vi.unstubAllGlobals();
  });

  // No refresh for a 404: the page was made after the delete, or just before
  // it. A refresh still loading makes Firefox undo the next full navigation.
  it.each([
    [204, 1],
    [404, 0],
  ])('sends it again, hidden meanwhile, and is done with a %s', async (status, refreshes) => {
    let answer = (_: Response): void => {};
    fetchMock.mockReturnValue(new Promise<Response>((resolve) => (answer = resolve)));
    render(page('alex'));
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith('/api/Journeys/j_1', { method: 'DELETE', keepalive: false });
    expect(screen.queryByText('Trip to York')).not.toBeInTheDocument();
    // Still stored: this page may be left too.
    expect(storedDeletes()).toHaveLength(1);

    await act(async () => answer(new Response(null, { status })));
    expect(storedDeletes()).toEqual([]);
    expect(getPendingDeletes().failures).toEqual([]);
    expect(screen.queryByText('Trip to York')).not.toBeInTheDocument();
    expect(refresh).toHaveBeenCalledTimes(refreshes);
  });

  it('shows it again and says so when it fails, and stops trying', async () => {
    fetchMock.mockResolvedValue(new Response('x', { status: 500 }));
    await act(async () => render(page('alex')));
    expect(screen.getByText('Trip to York')).toBeVisible();
    expect(getPendingDeletes().failures[0]?.message).toBe("Couldn't delete the journey. Try again.");
    expect(storedDeletes()).toEqual([]);
  });

  it('sends a tracked train to its own address', async () => {
    storeDelete({ kind: 'train', id: 't_1', account: 'alex', at: Date.now() });
    await act(async () => render(page('alex')));
    expect(fetchMock).toHaveBeenCalledWith('/api/Train/t_1', { method: 'DELETE', keepalive: false });
  });

  it("hides a train's own journey with it, and shows it again if that fails", async () => {
    sessionStorage.clear();
    storeDelete({ kind: 'train', id: 't_1', account: 'alex', at: Date.now(), journeys: ['j_1'] });
    let answer = (_: Response): void => {};
    fetchMock.mockReturnValue(new Promise<Response>((resolve) => (answer = resolve)));
    render(page('alex'));
    expect(screen.queryByText('Trip to York')).not.toBeInTheDocument();
    await act(async () => answer(new Response('x', { status: 500 })));
    expect(screen.getByText('Trip to York')).toBeVisible();
    expect(getPendingDeletes().failures[0]?.message).toBe("Couldn't stop tracking this train. Try again.");
  });

  it.each([
    ['another account', 'sam'],
    ['nobody', null],
  ])('sends nothing for %s, and drops it', (_, accountId) => {
    render(page(accountId));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(STORED_DELETES_KEY)).toBeNull();
    expect(screen.getByText('Trip to York')).toBeVisible();
  });

  it("waits when it isn't known who is logged in", () => {
    const { rerender } = render(page(undefined));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(storedDeletes()).toHaveLength(1);
    rerender(page('alex'));
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it('sends again on Back to a page the browser kept', async () => {
    await act(async () => render(page('alex')));
    storeDelete({ kind: 'journey', id: 'j_2', account: 'alex', at: Date.now() });
    const show = (persisted: boolean) =>
      act(async () => void window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted })));
    await show(false);
    expect(fetchMock).toHaveBeenCalledOnce();
    await show(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
