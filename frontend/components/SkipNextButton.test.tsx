import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { screen, fireEvent, waitFor } from '@testing-library/react';
import { testTemplateId } from '@/test/apiDefaults';
import { renderWithMantine } from '@/test/render';
import { KEPT_SKIP_KEY, keepSkip } from '@/lib/keptSkip';
import { SkipNextButton } from './SkipNextButton';

const pushMock = vi.fn();
const refreshMock = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: pushMock, refresh: refreshMock }),
  usePathname: () => '/journeys/regular',
  useSearchParams: () => new URLSearchParams(''),
}));

function skipped(templateIds: number[], serviceDates: string[] = ['2026-11-10']) {
  return new Response(
    JSON.stringify({
      serviceDate: serviceDates[0],
      serviceDates,
      templateIds,
      templatePublicIds: templateIds.map(testTemplateId),
      deletedJourneyIds: [],
    }),
    { status: 200 },
  );
}

describe('SkipNextButton', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
    pushMock.mockClear();
    refreshMock.mockClear();
    window.sessionStorage.clear();
  });
  afterEach(() => vi.unstubAllGlobals());

  it('asks first, skips the return too by default, then offers Undo', async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValueOnce(skipped([5, 6]));
    renderWithMantine(<SkipNextButton templateId={testTemplateId(5)} date="2026-11-10" paired />);

    fireEvent.click(screen.getByRole('button', { name: 'Skip next' }));
    expect(await screen.findByRole('dialog', { name: 'Skip 10 Nov 2026?' })).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Skip the return journey too' })).toBeChecked();
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Skip 10 Nov 2026' }));

    expect(await screen.findByText('Skipped 10 Nov 2026.')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/JourneyTemplates/${testTemplateId(5)}/skip`,
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ serviceDate: '2026-11-10', pair: true }) }),
    );
    expect(refreshMock).toHaveBeenCalled();

    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Skip next' })).toBeInTheDocument());
    expect(fetchMock).toHaveBeenCalledWith(`/api/JourneyTemplates/${testTemplateId(5)}/skip/2026-11-10`, {
      method: 'DELETE',
    });
    expect(fetchMock).toHaveBeenCalledWith(`/api/JourneyTemplates/${testTemplateId(6)}/skip/2026-11-10`, {
      method: 'DELETE',
    });
  });

  it('can leave the return journey alone, and offers no choice without one', async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValue(skipped([5]));
    const { unmount } = renderWithMantine(<SkipNextButton templateId={testTemplateId(5)} date="2026-11-10" paired />);
    fireEvent.click(screen.getByRole('button', { name: 'Skip next' }));
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Skip the return journey too' }));
    fireEvent.click(screen.getByRole('button', { name: 'Skip 10 Nov 2026' }));
    await screen.findByText('Skipped 10 Nov 2026.');
    expect(fetchMock).toHaveBeenLastCalledWith(
      `/api/JourneyTemplates/${testTemplateId(5)}/skip`,
      expect.objectContaining({ body: JSON.stringify({ serviceDate: '2026-11-10', pair: false }) }),
    );
    unmount();

    renderWithMantine(<SkipNextButton templateId={testTemplateId(7)} date="2026-11-10" />);
    fireEvent.click(screen.getByRole('button', { name: 'Skip next' }));
    await screen.findByRole('dialog', { name: 'Skip 10 Nov 2026?' });
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
  });

  it("shows the api's refusal and stays open when the journey has started", async () => {
    vi.mocked(fetch).mockResolvedValue(new Response('That journey has already started.', { status: 409 }));
    renderWithMantine(
      <SkipNextButton templateId={testTemplateId(5)} date="2026-11-10" label="Skip" afterSkipHref="/journeys" />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Skip 10 Nov 2026' }));
    expect(await screen.findByText('That journey has already started.')).toBeInTheDocument();
    expect(pushMock).not.toHaveBeenCalled();
  });

  it('keeps "Undo" when the refresh fails and the page loads again', async () => {
    // As the skip left it, the refresh never having finished.
    keepSkip(testTemplateId(5), { dates: ['2026-11-10'], templateIds: [testTemplateId(5), testTemplateId(6)] });
    renderWithMantine(
      <>
        <SkipNextButton keepUndo templateId={testTemplateId(7)} date="2026-11-10" />
        <SkipNextButton keepUndo templateId={testTemplateId(5)} date="2026-11-11" paired />
      </>,
    );
    expect(await screen.findByText('Skipped 10 Nov 2026.')).toBeInTheDocument();
    // The other regular journey's button is as it was.
    expect(screen.getByRole('button', { name: 'Skip next' })).toBeInTheDocument();

    const fetchMock = vi.mocked(fetch);
    fetchMock.mockImplementation(() => Promise.resolve(new Response(null, { status: 204 })));
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Skip next' })).toHaveLength(2));
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      `/api/JourneyTemplates/${testTemplateId(5)}/skip/2026-11-10`,
      `/api/JourneyTemplates/${testTemplateId(6)}/skip/2026-11-10`,
    ]);
  });

  it('keeps nothing once the page has refreshed, and shows nothing old', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(skipped([5]));
    const { unmount } = renderWithMantine(<SkipNextButton keepUndo templateId={testTemplateId(5)} date="2026-11-10" />);
    fireEvent.click(screen.getByRole('button', { name: 'Skip next' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Skip 10 Nov 2026' }));
    expect(await screen.findByText('Skipped 10 Nov 2026.')).toBeInTheDocument();
    await waitFor(() => expect(window.sessionStorage.getItem(KEPT_SKIP_KEY)).toBeNull());
    unmount();

    const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now() - 6 * 60_000);
    keepSkip(testTemplateId(5), { dates: ['2026-11-10'], templateIds: [testTemplateId(5)] });
    now.mockRestore();
    renderWithMantine(<SkipNextButton keepUndo templateId={testTemplateId(5)} date="2026-11-11" />);
    expect(screen.getByRole('button', { name: 'Skip next' })).toBeInTheDocument();
    expect(screen.queryByText('Skipped 10 Nov 2026.')).toBeNull();
  });

  it('neither leaves nor takes a kept skip without keepUndo', async () => {
    // Home's "Skip" on a journey: tonight's button is not the skipped one's.
    keepSkip(testTemplateId(5), { dates: ['2026-11-10'], templateIds: [testTemplateId(5)] });
    const kept = window.sessionStorage.getItem(KEPT_SKIP_KEY);
    const { unmount } = renderWithMantine(
      <SkipNextButton templateId={testTemplateId(5)} date="2026-11-11" label="Skip" />,
    );
    expect(screen.getByRole('button', { name: 'Skip' })).toBeInTheDocument();
    expect(window.sessionStorage.getItem(KEPT_SKIP_KEY)).toBe(kept);
    unmount();

    window.sessionStorage.clear();
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    try {
      vi.mocked(fetch).mockResolvedValueOnce(skipped([5], ['2026-11-11']));
      renderWithMantine(<SkipNextButton templateId={testTemplateId(5)} date="2026-11-11" label="Skip" />);
      fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
      fireEvent.click(await screen.findByRole('button', { name: 'Skip 11 Nov 2026' }));
      expect(await screen.findByText('Skipped 11 Nov 2026.')).toBeInTheDocument();
      expect(setItem.mock.calls.filter(([key]) => key === KEPT_SKIP_KEY)).toEqual([]);
    } finally {
      setItem.mockRestore();
    }
  });

  it('goes to afterSkipHref once skipped', async () => {
    vi.mocked(fetch).mockResolvedValue(skipped([5]));
    renderWithMantine(
      <SkipNextButton templateId={testTemplateId(5)} date="2026-11-10" label="Skip" afterSkipHref="/journeys" />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Skip 10 Nov 2026' }));
    await waitFor(() => expect(pushMock).toHaveBeenCalledWith('/journeys'));
  });

  it("says Couldn't skip this journey on a network failure", async () => {
    vi.mocked(fetch).mockRejectedValue(new TypeError('offline'));
    renderWithMantine(<SkipNextButton templateId={testTemplateId(5)} date="2026-11-10" />);
    fireEvent.click(screen.getByRole('button', { name: 'Skip next' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Skip 10 Nov 2026' }));
    expect(await screen.findByText("Couldn't skip this journey. Try again.")).toBeInTheDocument();
  });

  it('skips the next few dates at once, and undoes them all', async () => {
    const fetchMock = vi.mocked(fetch);
    const dates = ['2026-11-10', '2026-11-11', '2026-11-12'];
    fetchMock.mockResolvedValueOnce(skipped([5, 6], dates));
    renderWithMantine(<SkipNextButton templateId={testTemplateId(5)} date="2026-11-10" dates={dates} paired />);

    fireEvent.click(screen.getByRole('button', { name: 'Skip next' }));
    const howMany = await screen.findByRole('combobox', { name: 'How many dates' });
    expect(screen.getByRole('option', { name: 'Only 10 Nov 2026' })).toBeInTheDocument();
    fireEvent.change(howMany, { target: { value: '3' } });
    expect(screen.getByRole('dialog', { name: 'Skip 3 dates?' })).toBeInTheDocument();
    expect(screen.getByText('From 10 Nov 2026 up to 12 Nov 2026.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Skip 3 dates' }));

    expect(await screen.findByText('Skipped 3 dates, from 10 Nov 2026 up to 12 Nov 2026.')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/JourneyTemplates/${testTemplateId(5)}/skip`,
      expect.objectContaining({ body: JSON.stringify({ serviceDates: dates, pair: true }) }),
    );

    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Skip next' })).toBeInTheDocument());
    for (const id of [5, 6]) {
      for (const date of dates) {
        expect(fetchMock).toHaveBeenCalledWith(`/api/JourneyTemplates/${testTemplateId(id)}/skip/${date}`, {
          method: 'DELETE',
        });
      }
    }
  });
});
