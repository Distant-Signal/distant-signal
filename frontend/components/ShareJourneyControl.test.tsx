import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { screen, fireEvent, waitFor } from '@testing-library/react';
import type { ReactElement } from 'react';
import { testPublicId } from '@/test/apiDefaults';
import { renderWithMantine } from '@/test/render';
import { GroupSummariesProvider } from '@/lib/useGroupSummaries';
import type { GroupSummary } from '@/lib/types';
import { ShareJourneyControl } from './ShareJourneyControl';

const refreshMock = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: refreshMock }),
  usePathname: () => '/journeys/167',
  useSearchParams: () => new URLSearchParams(''),
}));

// Same reasoning as `GroupInviteLinkCard.test.tsx`'s own `ORIGIN` constant:
// a value that could never equal jsdom's own default origin, so every
// assertion below makes it obvious the rendered URL came from the prop,
// not from `window.location`.
const ORIGIN = 'https://distant-signal.example';

describe('ShareJourneyControl: link section', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
    refreshMock.mockClear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('is one share icon, with no text buttons beside it, and creates nothing on tap', async () => {
    const fetchMock = vi.mocked(fetch);
    renderWithMantine(<ShareJourneyControl journeyId="167" shareLink={null} origin={ORIGIN} />);
    const icon = screen.getByRole('button', { name: 'Share this journey' });
    expect(icon.textContent).toBe('');
    expect(icon.querySelector('svg[data-icon="share"]')).toHaveAttribute('aria-hidden', 'true');
    expect(screen.getAllByRole('button')).toHaveLength(1);

    fireEvent.click(icon);
    expect(await screen.findByRole('dialog', { name: 'Share this journey' })).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(refreshMock).not.toHaveBeenCalled();
  });

  it('with no link the popup says what a link does and offers "Create link" only', async () => {
    renderWithMantine(<ShareJourneyControl journeyId="167" shareLink={null} origin={ORIGIN} />);
    fireEvent.click(screen.getByRole('button', { name: 'Share this journey' }));

    expect(await screen.findByRole('button', { name: 'Create link' })).toBeInTheDocument();
    expect(screen.getByText('Anyone with the link can view this journey.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Regenerate' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Extend 30 days' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Revoke' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Journey link')).not.toBeInTheDocument();
  });

  it('with a link the popup shows the URL, Copy-or-share, Extend, Regenerate and Revoke, and no Create link', async () => {
    renderWithMantine(
      <ShareJourneyControl journeyId="167" shareLink={{ token: 'tok123', expiresAt: null }} origin={ORIGIN} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Share this journey' }));

    expect(await screen.findByDisplayValue(`${ORIGIN}/journeys/shared/tok123`)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Share journey link' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Extend 30 days' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Regenerate' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Revoke' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Create link' })).not.toBeInTheDocument();
  });

  it('keeps a just-created link when the popup is closed and reopened', async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ token: 'new', expiresAt: null }), { status: 200 }));
    renderWithMantine(<ShareJourneyControl journeyId="167" shareLink={null} origin={ORIGIN} />);
    fireEvent.click(screen.getByRole('button', { name: 'Share this journey' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Create link' }));
    expect(await screen.findByDisplayValue(`${ORIGIN}/journeys/shared/new`)).toBeInTheDocument();

    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'Share this journey' }));
    expect(await screen.findByDisplayValue(`${ORIGIN}/journeys/shared/new`)).toBeInTheDocument();
  });

  it('returns focus to the share icon when the popup closes', async () => {
    renderWithMantine(<ShareJourneyControl journeyId="167" shareLink={null} origin={ORIGIN} />);
    const icon = screen.getByRole('button', { name: 'Share this journey' });
    icon.focus();
    fireEvent.click(icon);
    await screen.findByRole('button', { name: 'Create link' });

    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await waitFor(() => expect(icon).toHaveFocus());
  });

  it('a viewer with no groups sees only the link section', async () => {
    renderWithMantine(<ShareJourneyControl journeyId="167" shareLink={null} origin={ORIGIN} />);
    fireEvent.click(screen.getByRole('button', { name: 'Share this journey' }));
    await screen.findByRole('button', { name: 'Create link' });
    expect(screen.queryByLabelText('Group')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Share' })).not.toBeInTheDocument();
  });
  it('states that the link works until it expires or is revoked', async () => {
    renderWithMantine(
      <ShareJourneyControl journeyId="167" shareLink={{ token: 'tok123', expiresAt: null }} origin={ORIGIN} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Share this journey' }));
    expect(await screen.findByText(/until it expires or you\s+revoke it\./)).toBeInTheDocument();
  });

  it('Create link POSTs and refreshes', async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ token: 'new', expiresAt: null }), { status: 200 }));

    renderWithMantine(<ShareJourneyControl journeyId="167" shareLink={null} origin={ORIGIN} />);
    fireEvent.click(screen.getByRole('button', { name: 'Share this journey' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Create link' }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('/api/Journeys/167/share-link', { method: 'POST' });
    });
    await waitFor(() => expect(refreshMock).toHaveBeenCalled());

    // Regression for the review finding: `busy` must be reset on the
    // success path too, not only on failure -- otherwise `loading={busy}`
    // (which Mantine's `Button` treats as `disabled`) leaves this button
    // permanently unclickable once a link has been created, since
    // `router.refresh()` reconciles this client component in place rather
    // than remounting it.
    // Tokens are hashed at rest (L14): the ONLY time a copyable URL exists
    // is right after this POST, so the component shows it from the
    // response itself (and the button flips to Regenerate).
    await waitFor(() => expect(screen.getByRole('button', { name: 'Regenerate' })).toBeEnabled());
    expect(screen.getByRole('textbox', { name: 'Journey link' })).toHaveValue(`${ORIGIN}/journeys/shared/new`);
    // The share action is an icon button named by its aria-label, with an
    // aria-hidden SVG rather than the old "⇪" text glyph.
    const shareButton = screen.getByRole('button', { name: 'Share journey link' });
    expect(shareButton.textContent).toBe('');
    expect(shareButton.querySelector('svg[data-icon="share"]')).toHaveAttribute('aria-hidden', 'true');
  });

  it('shows the expiry and Extend keeps the same link, updating the expiry', async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ token: null, expiresAt: '2026-11-20T12:00:00Z' }), { status: 200 }),
    );
    renderWithMantine(
      <ShareJourneyControl
        journeyId="167"
        shareLink={{ token: 'tok123', expiresAt: '2026-10-20T12:00:00Z' }}
        origin={ORIGIN}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Share this journey' }));
    expect(await screen.findByText(/^Expires /)).toBeInTheDocument();
    const before = screen.getByText(/^Expires /).textContent;
    fireEvent.click(screen.getByRole('button', { name: 'Extend 30 days' }));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('/api/Journeys/167/share-link/extend', { method: 'POST' });
    });
    await waitFor(() => expect(screen.getByText(/^Expires /).textContent).not.toBe(before));
    expect(screen.getByDisplayValue(`${ORIGIN}/journeys/shared/tok123`)).toBeInTheDocument();
  });

  it('an existing link whose token is not returned (hashed at rest) is described, not shown', async () => {
    renderWithMantine(
      <ShareJourneyControl journeyId="167" shareLink={{ token: null, expiresAt: null }} origin={ORIGIN} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Share this journey' }));
    expect(await screen.findByText(/can.t be shown again/)).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: 'Journey link' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Revoke' })).toBeInTheDocument();
  });

  it('Regenerate POSTs and refreshes', async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ token: 'new', expiresAt: null }), { status: 200 }));

    renderWithMantine(
      <ShareJourneyControl journeyId="167" shareLink={{ token: 'tok123', expiresAt: null }} origin={ORIGIN} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Share this journey' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Regenerate' }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('/api/Journeys/167/share-link', { method: 'POST' });
    });
    await waitFor(() => expect(refreshMock).toHaveBeenCalled());

    // Same regression as the "Create link" test above, but for Regenerate:
    // a successful regenerate must not leave Regenerate/Revoke stuck
    // disabled forever.
    await waitFor(() => expect(screen.getByRole('button', { name: 'Regenerate' })).toBeEnabled());
    expect(screen.getByRole('button', { name: 'Revoke' })).toBeEnabled();
  });

  it('Revoke DELETEs and refreshes', async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));

    renderWithMantine(
      <ShareJourneyControl journeyId="167" shareLink={{ token: 'tok123', expiresAt: null }} origin={ORIGIN} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Share this journey' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Revoke' }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('/api/Journeys/167/share-link', { method: 'DELETE' });
    });
    await waitFor(() => expect(refreshMock).toHaveBeenCalled());

    // Same regression as the "Create link" test above, but for Revoke:
    // a successful revoke must not leave Regenerate/Revoke stuck disabled
    // forever.
    await waitFor(() => expect(screen.getByRole('button', { name: 'Revoke' })).toBeEnabled());
    expect(screen.getByRole('button', { name: 'Regenerate' })).toBeEnabled();
  });

  it('a 401 on Create/Regenerate shows a login prompt, not the generic error', async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValue(new Response('no session', { status: 401 }));

    renderWithMantine(<ShareJourneyControl journeyId="167" shareLink={null} origin={ORIGIN} />);
    fireEvent.click(screen.getByRole('button', { name: 'Share this journey' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Create link' }));

    expect(await screen.findByRole('link', { name: "Log in to manage this journey's share link" })).toBeInTheDocument();
    expect(screen.queryByText("Couldn't create a share link. Try again.")).not.toBeInTheDocument();
    expect(refreshMock).not.toHaveBeenCalled();
  });

  it('a 401 on Revoke shows a login prompt, not the generic error', async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValue(new Response('no session', { status: 401 }));

    renderWithMantine(
      <ShareJourneyControl journeyId="167" shareLink={{ token: 'tok123', expiresAt: null }} origin={ORIGIN} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Share this journey' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Revoke' }));

    expect(await screen.findByRole('link', { name: "Log in to manage this journey's share link" })).toBeInTheDocument();
    expect(screen.queryByText('Could not revoke the share link.')).not.toBeInTheDocument();
    expect(refreshMock).not.toHaveBeenCalled();
  });

  it('a non-401 failure still shows the generic error', async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValue(new Response('boom', { status: 500 }));

    renderWithMantine(<ShareJourneyControl journeyId="167" shareLink={null} origin={ORIGIN} />);
    fireEvent.click(screen.getByRole('button', { name: 'Share this journey' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Create link' }));

    expect(await screen.findByText("Couldn't create a share link. Try again.")).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: "Log in to manage this journey's share link" })).not.toBeInTheDocument();
  });
});

function renderWithGroups(ui: ReactElement, groups: GroupSummary[] | null = []) {
  return renderWithMantine(<GroupSummariesProvider groups={groups}>{ui}</GroupSummariesProvider>);
}

const GROUPS_FIXTURE: GroupSummary[] = [
  { id: 'grp-1', name: 'Commuters', role: 'member', memberCount: 3 },
  { id: 'grp-2', name: 'Family', role: 'owner', memberCount: 2 },
];

describe('ShareJourneyControl: group section', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each([
    ['zero groups', []],
    ['an anonymous visitor (null groups)', null],
  ])('has no group section for %s', async (_name, groups) => {
    renderWithGroups(<ShareJourneyControl journeyId={testPublicId(7)} shareLink={null} origin={ORIGIN} />, groups);
    fireEvent.click(screen.getByRole('button', { name: 'Share this journey' }));
    await screen.findByRole('button', { name: 'Create link' });
    expect(screen.queryByLabelText('Group')).not.toBeInTheDocument();
  });

  it('has no group section with no GroupSummariesProvider in the tree at all', async () => {
    renderWithMantine(<ShareJourneyControl journeyId={testPublicId(7)} shareLink={null} origin={ORIGIN} />);
    fireEvent.click(screen.getByRole('button', { name: 'Share this journey' }));
    await screen.findByRole('button', { name: 'Create link' });
    expect(screen.queryByLabelText('Group')).not.toBeInTheDocument();
  });

  it('shows the group picker beside the link section once the viewer has at least one group', async () => {
    renderWithGroups(
      <ShareJourneyControl journeyId={testPublicId(7)} shareLink={null} origin={ORIGIN} />,
      GROUPS_FIXTURE,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Share this journey' }));
    expect(await screen.findByRole('button', { name: 'Create link' })).toBeInTheDocument();

    const [select] = await screen.findAllByLabelText('Group');
    fireEvent.click(select!);
    expect(await screen.findByText('Commuters')).toBeInTheDocument();
    expect(screen.getByText('Family')).toBeInTheDocument();
  });

  it('POSTs the chosen groupId and shows a success confirmation without closing the modal', async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));

    renderWithGroups(
      <ShareJourneyControl journeyId={testPublicId(7)} shareLink={null} origin={ORIGIN} />,
      GROUPS_FIXTURE,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Share this journey' }));
    const [select] = await screen.findAllByLabelText('Group');
    fireEvent.click(select!);
    fireEvent.click(await screen.findByText('Commuters'));
    fireEvent.click(screen.getByRole('button', { name: 'Share' }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/groups/grp-1/journeys',
        expect.objectContaining({ method: 'POST', body: JSON.stringify({ journeyId: testPublicId(7) }) }),
      );
    });
    expect(await screen.findByText('Added to Commuters.')).toBeInTheDocument();
    // The modal itself is still open -- the confirm button is still there,
    // allowing a second group to be picked without reopening.
    expect(screen.getByRole('button', { name: 'Share' })).toBeInTheDocument();
  });

  it('shows a real error, not silence, when the share request fails', async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValue(new Response('Something went wrong', { status: 500 }));

    renderWithGroups(
      <ShareJourneyControl journeyId={testPublicId(7)} shareLink={null} origin={ORIGIN} />,
      GROUPS_FIXTURE,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Share this journey' }));
    const [select] = await screen.findAllByLabelText('Group');
    fireEvent.click(select!);
    fireEvent.click(await screen.findByText('Commuters'));
    fireEvent.click(screen.getByRole('button', { name: 'Share' }));

    expect(await screen.findByText("Couldn't share this journey. Try again.")).toBeInTheDocument();
    expect(screen.queryByText(/Added to/)).not.toBeInTheDocument();
  });

  it('shows a login prompt on a 401 rather than the raw rejection text', async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValue(new Response('unauthorized', { status: 401 }));

    renderWithGroups(
      <ShareJourneyControl journeyId={testPublicId(7)} shareLink={null} origin={ORIGIN} />,
      GROUPS_FIXTURE,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Share this journey' }));
    const [select] = await screen.findAllByLabelText('Group');
    fireEvent.click(select!);
    fireEvent.click(await screen.findByText('Commuters'));
    fireEvent.click(screen.getByRole('button', { name: 'Share' }));

    expect(await screen.findByText('Log in to share this journey')).toBeInTheDocument();
    expect(screen.queryByText('unauthorized')).not.toBeInTheDocument();
  });
});

const COMMUTERS = { id: 'grp-1', name: 'Commuters' };
const FAMILY = { id: 'grp-2', name: 'Family' };

async function openShareMenu() {
  fireEvent.click(await screen.findByRole('button', { name: 'Share this journey' }));
  await screen.findByRole('button', { name: 'Create link' });
}

async function pickableGroups(): Promise<string[]> {
  const [select] = await screen.findAllByLabelText('Group');
  fireEvent.click(select!);
  return screen.getAllByRole('option').map((option) => option.textContent);
}

describe('ShareJourneyControl: groups it is already shared with', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function renderShared(sharedWithGroups: { id: string; name: string }[], groups = GROUPS_FIXTURE) {
    renderWithGroups(
      <ShareJourneyControl
        journeyId={testPublicId(7)}
        shareLink={null}
        origin={ORIGIN}
        sharedWithGroups={sharedWithGroups}
      />,
      groups,
    );
  }

  it('with none shared offers every group and has no "Shared with" list', async () => {
    renderShared([]);
    await openShareMenu();
    expect(screen.queryByRole('heading', { name: 'Shared with' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Unshare with/ })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Share with' })).toBeInTheDocument();
    expect(await pickableGroups()).toEqual(['Commuters', 'Family']);
  });

  it('lists a shared group as Shared with an Unshare button, and only offers the others', async () => {
    renderShared([COMMUTERS]);
    await openShareMenu();
    expect(screen.getByRole('heading', { name: 'Shared with' })).toBeInTheDocument();
    const list = screen.getByRole('list', { name: 'Groups this journey is shared with' });
    expect(list).toHaveTextContent('Commuters');
    expect(list).toHaveTextContent('Shared');
    expect(screen.getByRole('button', { name: 'Unshare with Commuters' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Unshare with Family' })).not.toBeInTheDocument();
    expect(await pickableGroups()).toEqual(['Family']);
  });

  it('says so and offers no picker when it is shared with all of the groups', async () => {
    renderShared([COMMUTERS, FAMILY]);
    await openShareMenu();
    expect(screen.getByText('Shared with all your groups.')).toBeInTheDocument();
    expect(screen.queryByLabelText('Group')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Share with' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Unshare with Commuters' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Unshare with Family' })).toBeInTheDocument();
  });

  it('Unshare DELETEs by the journey and group ids, then offers the group again and announces it', async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));
    renderShared([COMMUTERS]);
    await openShareMenu();

    fireEvent.click(screen.getByRole('button', { name: 'Unshare with Commuters' }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(`/api/groups/grp-1/journeys/${testPublicId(7)}`, { method: 'DELETE' });
    });
    expect(await screen.findByText('Stopped sharing with Commuters.')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Stopped sharing with Commuters.');
    expect(screen.queryByRole('button', { name: 'Unshare with Commuters' })).not.toBeInTheDocument();
    expect(await pickableGroups()).toEqual(['Commuters', 'Family']);
  });

  it('puts the group back and says why when Unshare fails', async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValue(new Response('boom', { status: 500 }));
    renderShared([COMMUTERS]);
    await openShareMenu();

    fireEvent.click(screen.getByRole('button', { name: 'Unshare with Commuters' }));

    expect(await screen.findByText("Couldn't unshare this journey. Try again.")).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent("Couldn't unshare this journey.");
    expect(screen.getByRole('button', { name: 'Unshare with Commuters' })).toBeInTheDocument();
    expect(screen.queryByText(/Stopped sharing/)).not.toBeInTheDocument();
    expect(await pickableGroups()).toEqual(['Family']);
  });

  it('puts the group back when Unshare fails to reach the server', async () => {
    vi.mocked(fetch).mockRejectedValue(new TypeError('offline'));
    renderShared([COMMUTERS]);
    await openShareMenu();

    fireEvent.click(screen.getByRole('button', { name: 'Unshare with Commuters' }));

    expect(await screen.findByText(/Couldn't unshare this journey\./)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Unshare with Commuters' })).toBeInTheDocument();
  });

  it('treats a 404 on Unshare as already unshared', async () => {
    vi.mocked(fetch).mockResolvedValue(new Response('no shared journey with that id', { status: 404 }));
    renderShared([COMMUTERS]);
    await openShareMenu();

    fireEvent.click(screen.getByRole('button', { name: 'Unshare with Commuters' }));

    expect(await screen.findByText('Stopped sharing with Commuters.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Unshare with Commuters' })).not.toBeInTheDocument();
  });

  it('shows a login prompt and keeps the group when Unshare gets a 401', async () => {
    vi.mocked(fetch).mockResolvedValue(new Response('unauthorized', { status: 401 }));
    renderShared([COMMUTERS]);
    await openShareMenu();

    fireEvent.click(screen.getByRole('button', { name: 'Unshare with Commuters' }));

    expect(await screen.findByText('Log in to share this journey')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Unshare with Commuters' })).toBeInTheDocument();
  });

  it('moves a group into the Shared with list after Share, and out of the picker', async () => {
    vi.mocked(fetch).mockResolvedValue(new Response(null, { status: 204 }));
    renderShared([]);
    await openShareMenu();
    const [select] = await screen.findAllByLabelText('Group');
    fireEvent.click(select!);
    fireEvent.click(await screen.findByText('Commuters'));
    fireEvent.click(screen.getByRole('button', { name: 'Share' }));

    expect(await screen.findByRole('button', { name: 'Unshare with Commuters' })).toBeInTheDocument();
    expect(await screen.findByText('Added to Commuters.')).toBeInTheDocument();
    expect(await pickableGroups()).toEqual(['Family']);
  });

  it('takes the group back out of the list when Share fails', async () => {
    vi.mocked(fetch).mockResolvedValue(new Response('boom', { status: 500 }));
    renderShared([]);
    await openShareMenu();
    const [select] = await screen.findAllByLabelText('Group');
    fireEvent.click(select!);
    fireEvent.click(await screen.findByText('Commuters'));
    fireEvent.click(screen.getByRole('button', { name: 'Share' }));

    expect(await screen.findByText("Couldn't share this journey. Try again.")).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Unshare with Commuters' })).not.toBeInTheDocument();
    expect(await pickableGroups()).toEqual(['Commuters', 'Family']);
  });

  it('keeps a change when the menu is closed and reopened', async () => {
    vi.mocked(fetch).mockResolvedValue(new Response(null, { status: 204 }));
    renderShared([COMMUTERS]);
    await openShareMenu();
    fireEvent.click(screen.getByRole('button', { name: 'Unshare with Commuters' }));
    await screen.findByText('Stopped sharing with Commuters.');

    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await openShareMenu();
    expect(screen.queryByRole('button', { name: 'Unshare with Commuters' })).not.toBeInTheDocument();
  });

  it('has no group section for a viewer with no groups and nothing shared', async () => {
    renderShared([], []);
    await openShareMenu();
    expect(screen.queryByRole('heading', { name: 'Share with' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Shared with' })).not.toBeInTheDocument();
  });
});
