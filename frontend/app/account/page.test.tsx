import { describe, it, expect, vi } from 'vitest';
import { screen } from '@testing-library/react';
import { renderWithMantine } from '@/test/render';
import AccountPage from './page';
import { getSessionOrLoggedOut } from '@/lib/api';

vi.mock('@/lib/api', () => ({
  getSessionOrLoggedOut: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/account',
  useSearchParams: () => new URLSearchParams(''),
}));

describe('AccountPage', () => {
  it('asks an anonymous visitor to log in and offers no data actions', async () => {
    vi.mocked(getSessionOrLoggedOut).mockResolvedValue({
      authenticated: false,
      id: null,
      username: null,
      name: null,
      groups: [],
      personalTokensEnabled: false,
      regularJourneyRecurrenceEnabled: false,
      regularJourneyDayOverridesEnabled: false,
      calendarFeedEnabled: false,
      webhooksEnabled: false,
      recentlyDeletedEnabled: false,
      logoutEverywhereEnabled: false,
      analyticsOptIn: false,
    });
    renderWithMantine(await AccountPage());
    expect(screen.getByText(/Log in to download your data/)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Download my data' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Delete my account' })).toBeNull();
  });

  it('offers a download link to the export endpoint and the delete flow when logged in', async () => {
    vi.mocked(getSessionOrLoggedOut).mockResolvedValue({
      authenticated: true,
      id: 'user-1',
      username: null,
      name: 'Ada',
      groups: [],
      personalTokensEnabled: false,
      regularJourneyRecurrenceEnabled: false,
      regularJourneyDayOverridesEnabled: false,
      calendarFeedEnabled: false,
      webhooksEnabled: false,
      recentlyDeletedEnabled: false,
      logoutEverywhereEnabled: false,
      analyticsOptIn: false,
    });
    renderWithMantine(await AccountPage());
    const link = screen.getByRole('link', { name: 'Download my data' });
    expect(link).toHaveAttribute('href', '/api/account/export');
    expect(link).toHaveAttribute('download');
    expect(screen.getByRole('button', { name: 'Delete my account' })).toBeInTheDocument();
  });

  it('states the retention periods, including the 14-day backup window', async () => {
    vi.mocked(getSessionOrLoggedOut).mockResolvedValue({
      authenticated: true,
      id: 'user-1',
      username: null,
      name: 'Ada',
      groups: [],
      personalTokensEnabled: false,
      regularJourneyRecurrenceEnabled: false,
      regularJourneyDayOverridesEnabled: false,
      calendarFeedEnabled: false,
      webhooksEnabled: false,
      recentlyDeletedEnabled: false,
      logoutEverywhereEnabled: false,
      analyticsOptIn: false,
    });
    renderWithMantine(await AccountPage());
    expect(screen.getByText(/18 months after the day of travel/)).toBeInTheDocument();
    expect(screen.getByText(/can stay in them for up to 14\s+days/)).toBeInTheDocument();
  });

  it('explains that a different login method starts a separate account', async () => {
    vi.mocked(getSessionOrLoggedOut).mockResolvedValue({
      authenticated: true,
      id: 'user-1',
      username: null,
      name: 'Ada',
      groups: [],
      personalTokensEnabled: false,
      regularJourneyRecurrenceEnabled: false,
      regularJourneyDayOverridesEnabled: false,
      calendarFeedEnabled: false,
      webhooksEnabled: false,
      recentlyDeletedEnabled: false,
      logoutEverywhereEnabled: false,
      analyticsOptIn: false,
    });
    renderWithMantine(await AccountPage());
    const region = screen.getByRole('region', { name: 'Logging in another way' });
    expect(region).toHaveTextContent(/separate account with no journeys/);
    expect(region).not.toHaveTextContent(/Google|Microsoft|account settings|link/i);
  });

  it('shows the log out options the menu no longer carries, gated by the session', async () => {
    vi.mocked(getSessionOrLoggedOut).mockResolvedValue({
      authenticated: true,
      id: 'user-1',
      username: null,
      name: 'Ada',
      groups: [],
      personalTokensEnabled: true,
      regularJourneyRecurrenceEnabled: false,
      regularJourneyDayOverridesEnabled: false,
      calendarFeedEnabled: false,
      webhooksEnabled: false,
      recentlyDeletedEnabled: false,
      logoutEverywhereEnabled: true,
      analyticsOptIn: false,
    });
    renderWithMantine(await AccountPage());
    const region = screen.getByRole('region', { name: 'Logging out of other devices' });
    expect(region).toContainElement(screen.getByRole('button', { name: 'Log out other sessions' }));
    expect(region).toContainElement(screen.getByRole('button', { name: 'Log out everywhere' }));
    expect(region).toContainElement(screen.getByRole('button', { name: 'Revoke all API tokens' }));
  });
});
